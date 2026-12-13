import os, uuid, httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Any, Dict, Optional

router = APIRouter(prefix="/api/slicer", tags=["slicer"])
ORCA_URL = os.getenv("ORCA_WORKER_URL", "http://orca-worker:8001")

class SliceModelPayload(BaseModel):
    model_file_path: str
    printer_profile: str
    filament_profile: str
    process_profile: str
    overrides: Dict[str, Any] = {}
    post_process_script: Optional[str] = None

@router.get("/profiles")
async def get_available_profiles():
    async with httpx.AsyncClient() as client:
        resp = await client.get(f"{ORCA_URL}/profiles", timeout=15.0)
        resp.raise_for_status()
        return resp.json()

@router.post("/models/{model_id}/slice")
async def trigger_slice(model_id: str, payload: SliceModelPayload):
    # Ruta temporal en el volumen compartido /data/staging
    staging_gcode = f"/data/staging/{model_id}_{uuid.uuid4().hex[:8]}.gcode"

    async with httpx.AsyncClient() as client:
        resp = await client.post(
            f"{ORCA_URL}/slice",
            json={
                "model_path": payload.model_file_path,
                "output_gcode_path": staging_gcode,
                "printer_profile": payload.printer_profile,
                "filament_profile": payload.filament_profile,
                "process_profile": payload.process_profile,
                "overrides": payload.overrides,
                "post_process_script": payload.post_process_script
            },
            timeout=120.0
        )
        if resp.status_code != 200:
            raise HTTPException(status_code=500, detail=resp.text)

    # AQUÍ: Llamar al servicio interno de ingesta/revisiones de PrintStash
    # (ej. modules/library/revisions) para registrar `staging_gcode` como
    # nueva revisión del `model_id` y extraer sus metadatos G-code.
    return {
        "message": "Laminado completado",
        "gcode_staging_path": staging_gcode,
        "overrides": payload.overrides
    }
