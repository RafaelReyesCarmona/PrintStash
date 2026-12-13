import os, uuid, httpx
from pathlib import Path
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Any, Dict, Optional

router = APIRouter(prefix="/api/v1/slicer", tags=["slicer"])
ORCA_URL = os.getenv("ORCA_WORKER_URL", "http://orca-worker:8001")

class SliceFilePayload(BaseModel):
    printer_profile: str
    filament_profile: str
    process_profile: str
    overrides: Dict[str, Any] = {}
    post_process_script: Optional[str] = None

def resolve_file_path_in_data(file_id: int) -> str:
    """
    Busca el archivo en /data/library o consulta la tabla de archivos de PrintStash.
    Ajusta esta consulta si usas el repositorio/DBSession nativo de PrintStash.
    """
    import sqlite3
    db_path = Path("/data/printstash.db") # Verifica el nombre de tu archivo .db en /data
    if db_path.exists():
        conn = sqlite3.connect(str(db_path))
        cur = conn.cursor()
        # Busca en la tabla de archivos (files / artifact_files)
        for table in ("files", "artifact_files", "model_files"):
            try:
                cur.execute(f"SELECT storage_path FROM {table} WHERE id = ?", (file_id,))
                row = cur.fetchone()
                if row and row[0]:
                    full_path = Path("/data") / row[0].lstrip("/")
                    if full_path.exists():
                        return str(full_path)
            except sqlite3.OperationalError:
                continue
        conn.close()
    raise HTTPException(status_code=404, detail=f"No se encontró el archivo físico para file_id={file_id}")

@router.get("/profiles")
async def get_available_profiles():
    async with httpx.AsyncClient() as client:
        try:
            resp = await client.get(f"{ORCA_URL}/profiles", timeout=15.0)
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"No se pudo conectar con orca-worker: {e}")

@router.post("/files/{file_id}/slice")
async def trigger_slice_by_file(file_id: int, payload: SliceFilePayload):
    model_file_path = resolve_file_path_in_data(file_id)
    staging_dir = Path("/data/staging")
    staging_dir.mkdir(parents=True, exist_ok=True)
    staging_gcode = str(staging_dir / f"file_{file_id}_{uuid.uuid4().hex[:8]}.gcode")

    async with httpx.AsyncClient() as client:
        resp = await client.post(
            f"{ORCA_URL}/slice",
            json={
                "model_path": model_file_path,
                "output_gcode_path": staging_gcode,
                "printer_profile": payload.printer_profile,
                "filament_profile": payload.filament_profile,
                "process_profile": payload.process_profile,
                "overrides": payload.overrides,
                "post_process_script": payload.post_process_script
            },
            timeout=180.0
        )
        if resp.status_code != 200:
            raise HTTPException(status_code=500, detail=f"Fallo en OrcaSlicer: {resp.text}")

    return {
        "status": "success",
        "gcode_path": staging_gcode,
        "download_url": f"/api/v1/slicer/download/{Path(staging_gcode).name}"
    }
