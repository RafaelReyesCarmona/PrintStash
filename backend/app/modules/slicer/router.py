import os
import sqlite3
import uuid
import shutil
import hashlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

router = APIRouter(prefix="/api/v1/slicer", tags=["slicer"])
ORCA_URL = os.getenv("ORCA_WORKER_URL", "http://orca-worker:8001")
DATA_DIR = Path(os.getenv("DATA_DIR", "/data"))


class SliceModelPayload(BaseModel):
    file_id: Optional[int] = None
    model_file_path: Optional[str] = None
    printer_profile: str
    filament_profile: str
    process_profile: str
    overrides: Dict[str, Any] = {}
    post_process_script: Optional[str] = None


class InspectProfilePayload(BaseModel):
    printer_profile: str
    filament_profile: str
    process_profile: str


class SaveCustomProfilePayload(BaseModel):
    category: str
    name: str
    base_profile: str
    overrides: Dict[str, Any]


class AttachGcodeRequest(BaseModel):
    gcode_staging_path: str
    custom_name: Optional[str] = None


def resolve_physical_file_path(file_id: int) -> str:
    """Lee la columna 'path' de /data/db/printstash.sqlite para el file_id dado."""
    db_path = DATA_DIR / "db" / "printstash.sqlite"
    if not db_path.exists():
        raise FileNotFoundError(f"Base de datos no encontrada en {db_path}")

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]

    row_dict = None
    for tbl in tables:
        if "file" in tbl.lower():
            try:
                row = cur.execute(f"SELECT * FROM {tbl} WHERE id = ?", (file_id,)).fetchone()
                if row:
                    row_dict = dict(row)
                    break
            except Exception:
                continue
    conn.close()

    if not row_dict:
        raise FileNotFoundError(f"No se encontró registro en {db_path} para file_id={file_id}")

    raw_path = row_dict.get("path")
    if raw_path:
        p = Path(raw_path)
        if p.exists() and p.is_file():
            return str(p)
        p_rel = DATA_DIR / str(raw_path).lstrip("/")
        if p_rel.exists() and p_rel.is_file():
            return str(p_rel)

    raise FileNotFoundError(f"Archivo físico no hallado en disco: {raw_path}")


@router.get("/brands")
async def get_available_brands():
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get(f"{ORCA_URL}/brands", timeout=30.0)
            resp.raise_for_status()
            return resp.json()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Error conectando con orca-worker /brands: {e}")


@router.get("/profiles")
async def get_available_profiles(brand: Optional[str] = None, printer_name: Optional[str] = None):
    params = {}
    if brand:
        params["brand"] = brand
    if printer_name:
        params["printer_name"] = printer_name
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get(f"{ORCA_URL}/profiles", params=params, timeout=30.0)
            resp.raise_for_status()
            return resp.json()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Error conectando con orca-worker /profiles: {e}")


@router.post("/profiles/inspect")
async def inspect_profile_values(payload: InspectProfilePayload):
    async with httpx.AsyncClient() as client:
        resp = await client.post(f"{ORCA_URL}/profiles/inspect", json=payload.model_dump(), timeout=20.0)
        if resp.status_code != 200:
            raise HTTPException(status_code=resp.status_code, detail=resp.text)
        return resp.json()


@router.post("/profiles/save")
async def save_custom_profile(payload: SaveCustomProfilePayload):
    async with httpx.AsyncClient() as client:
        resp = await client.post(f"{ORCA_URL}/profiles/save", json=payload.model_dump(), timeout=20.0)
        if resp.status_code != 200:
            raise HTTPException(status_code=resp.status_code, detail=resp.text)
        return resp.json()


@router.post("/models/{model_id}/slice")
async def trigger_slice(model_id: str, payload: SliceModelPayload):
    if payload.file_id is not None:
        try:
            physical_model_path = resolve_physical_file_path(payload.file_id)
        except FileNotFoundError as e:
            raise HTTPException(status_code=404, detail=str(e))
    elif payload.model_file_path:
        physical_model_path = payload.model_file_path
    else:
        raise HTTPException(status_code=400, detail="Debe proporcionarse file_id o model_file_path")

    staging_dir = DATA_DIR / "staging"
    staging_dir.mkdir(parents=True, exist_ok=True)
    staging_gcode = str(staging_dir / f"{model_id}_{uuid.uuid4().hex[:8]}.gcode")

    async with httpx.AsyncClient() as client:
        resp = await client.post(
            f"{ORCA_URL}/slice",
            json={
                "model_path": physical_model_path,
                "output_gcode_path": staging_gcode,
                "printer_profile": payload.printer_profile,
                "filament_profile": payload.filament_profile,
                "process_profile": payload.process_profile,
                "overrides": payload.overrides,
                "post_process_script": payload.post_process_script,
            },
            timeout=180.0,
        )
        if resp.status_code != 200:
            raise HTTPException(status_code=500, detail=resp.text)

    return {
        "message": "Laminado completado",
        "gcode_path": staging_gcode,
        "gcode_staging_path": staging_gcode,
        "resolved_model_path": physical_model_path,
        "overrides": payload.overrides,
    }


@router.post("/files/{file_id}/slice")
async def trigger_slice_by_file(file_id: int, payload: SliceModelPayload):
    payload.file_id = file_id
    return await trigger_slice(f"file_{file_id}", payload)


@router.get("/staging/{filename}")
async def download_staged_gcode(filename: str):
    """Permite descargar al navegador o leer en el visor 3D el .gcode generado."""
    safe_name = Path(filename).name
    file_path = DATA_DIR / "staging" / safe_name
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Archivo G-code no encontrado en staging")
    return FileResponse(
        path=str(file_path),
        media_type="text/plain",
        filename=safe_name,
    )


@router.post("/files/{file_id}/attach")
async def attach_gcode_to_model(file_id: int, req: AttachGcodeRequest):
    """Copia el .gcode desde staging a /data/files/_objects/v0 y lo registra en el modelo dueño de file_id."""
    safe_name = Path(req.gcode_staging_path).name
    src_path = DATA_DIR / "staging" / safe_name
    if not src_path.exists():
        raise HTTPException(status_code=404, detail="El archivo G-code temporal ya no existe")

    raw_bytes = src_path.read_bytes()
    sha256_hash = hashlib.sha256(raw_bytes).hexdigest()
    size_bytes = len(raw_bytes)

    db_path = DATA_DIR / "db" / "printstash.sqlite"
    conn = sqlite3.connect(str(db_path))
    cur = conn.cursor()

    tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
    file_table = next((t for t in tables if t in ("model_files", "files") or "file" in t.lower()), None)
    if not file_table:
        conn.close()
        raise HTTPException(status_code=500, detail="No se encontró la tabla de archivos en SQLite")

    row_model = cur.execute(f"SELECT model_id FROM {file_table} WHERE id = ?", (file_id,)).fetchone()
    if not row_model:
        conn.close()
        raise HTTPException(status_code=404, detail=f"No se encontró el archivo origen id={file_id}")
    real_model_id = row_model[0]

    obj_dir = DATA_DIR / "files" / "_objects" / "v0"
    obj_dir.mkdir(parents=True, exist_ok=True)
    dest_filename = f"{uuid.uuid4().hex}.gcode"
    dest_path = obj_dir / dest_filename
    shutil.copy2(str(src_path), str(dest_path))

    display_name = req.custom_name.strip() if req.custom_name else safe_name
    if not display_name.endswith(".gcode"):
        display_name += ".gcode"

    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f")
    db_file_path = f"/data/files/_objects/v0/{dest_filename}"

    row_ver = cur.execute(
        f"SELECT COALESCE(MAX(version), 0) + 1 FROM {file_table} WHERE model_id = ?",
        (real_model_id,),
    ).fetchone()
    next_version = row_ver[0] if row_ver else 1

    cur.execute(
        f"""
        INSERT INTO {file_table} (
            model_id, path, original_filename, file_type, version,
            size_bytes, sha256, is_recommended, is_external, uploaded_at
        ) VALUES (?, ?, ?, 'GCODE', ?, ?, ?, 0, 0, ?)
        """,
        (real_model_id, db_file_path, display_name, next_version, size_bytes, sha256_hash, now_str),
    )
    new_id = cur.lastrowid
    conn.commit()
    conn.close()

    return {"status": "attached", "file_id": new_id, "model_id": real_model_id, "filename": display_name}
