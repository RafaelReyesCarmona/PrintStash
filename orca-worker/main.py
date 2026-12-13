import json, os, subprocess, uuid
from pathlib import Path
from typing import Any, Dict, Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="PrintStash OrcaSlicer Worker")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PROFILES_DIR = Path("/opt/profiles-db")
ORCA_BIN = "/opt/orcaslicer-bin/AppRun"
TEMP_DIR = Path("/tmp/orca_jobs")
TEMP_DIR.mkdir(parents=True, exist_ok=True)


class SliceRequest(BaseModel):
    model_path: str
    output_gcode_path: str
    printer_profile: str
    filament_profile: str
    process_profile: str
    overrides: Dict[str, Any] = {}
    post_process_script: Optional[str] = None


@app.get("/profiles")
def list_profiles():
    """Clasifica los perfiles de OrcaSlicer en printers, filaments y processes."""
    printers, filaments, processes = [], [], []
    orca_root = PROFILES_DIR / "profiles" / "orcaslicer"

    if orca_root.exists():
        for p in orca_root.rglob("*.json"):
            # Ignorar metadatos internos (_meta.json, _releases, _resources)
            if any(part.startswith("_") for part in p.parts):
                continue
            rel = str(p.relative_to(PROFILES_DIR)).replace("\\", "/")
            if "/machine/" in rel:
                printers.append(rel)
            elif "/filament/" in rel:
                filaments.append(rel)
            elif "/process/" in rel:
                processes.append(rel)

    return {
        "printers": sorted(printers),
        "filaments": sorted(filaments),
        "processes": sorted(processes),
    }


@app.post("/slice")
def slice_model(req: SliceRequest):
    job_id = str(uuid.uuid4())
    job_dir = TEMP_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    base_process_path = PROFILES_DIR / req.process_profile
    if not base_process_path.exists():
        raise HTTPException(status_code=404, detail=f"Perfil de proceso no encontrado: {req.process_profile}")

    process_data = json.loads(base_process_path.read_text(encoding="utf-8"))
    process_data.update(req.overrides)

    if req.post_process_script:
        existing_scripts = process_data.get("post_process", [])
        if isinstance(existing_scripts, str):
            existing_scripts = [existing_scripts] if existing_scripts else []
        existing_scripts.append(req.post_process_script)
        process_data["post_process"] = existing_scripts

    custom_process_file = job_dir / "custom_process.json"
    custom_process_file.write_text(json.dumps(process_data, indent=2), encoding="utf-8")

    printer_path = PROFILES_DIR / req.printer_profile
    filament_path = PROFILES_DIR / req.filament_profile

    cmd = [
        "xvfb-run", "-a", ORCA_BIN,
        "--slice", "0",
        "--load-settings", f"{printer_path};{custom_process_file}",
        "--load-filaments", str(filament_path),
        "--output", req.output_gcode_path,
        req.model_path,
    ]

    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0 or not os.path.exists(req.output_gcode_path):
        raise HTTPException(status_code=500, detail=f"Error laminando: {result.stderr}")

    return {
        "status": "success",
        "job_id": job_id,
        "gcode_path": req.output_gcode_path,
        "applied_overrides": req.overrides,
    }
