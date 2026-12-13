import json, os, subprocess, uuid
from pathlib import Path
from typing import Any, Dict, Optional
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI(title="PrintStash OrcaSlicer Worker")

PROFILES_DIR = Path("/opt/profiles-db")
ORCA_BIN = "/opt/orcaslicer-bin/AppRun"
TEMP_DIR = Path("/tmp/orca_jobs")
TEMP_DIR.mkdir(parents=True, exist_ok=True)

class SliceRequest(BaseModel):
    model_path: str                # Ej: /data/library/models/pieza.stl
    output_gcode_path: str         # Ej: /data/staging/pieza_sliced.gcode
    printer_profile: str           # Ruta relativa en profiles-db
    filament_profile: str          # Ruta relativa en profiles-db
    process_profile: str           # Ruta relativa en profiles-db
    overrides: Dict[str, Any] = {} # Ajuste fino: {"layer_height": "0.16", "sparse_infill_density": "25%"}
    post_process_script: Optional[str] = None # Ej: "/opt/orca/post_scripts/add_thumbnails.py"

@app.get("/profiles")
def list_profiles():
    """Devuelve el índice de perfiles disponibles desde slicer-profiles-db."""
    index_file = PROFILES_DIR / "index.json"
    if index_file.exists():
        return json.loads(index_file.read_text(encoding="utf-8"))
    # Fallback escaneando directorios si no hay index.json
    return {
        "orcaslicer": [str(p.relative_to(PROFILES_DIR)) for p in PROFILES_DIR.rglob("*.json")]
    }

@app.post("/slice")
def slice_model(req: SliceRequest):
    job_id = str(uuid.uuid4())
    job_dir = TEMP_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    # 1. Cargar perfil de proceso base y aplicar ajuste fino (overrides)
    base_process_path = PROFILES_DIR / req.process_profile
    if not base_process_path.exists():
        raise HTTPException(status_code=404, detail="Perfil de proceso no encontrado")

    process_data = json.loads(base_process_path.read_text(encoding="utf-8"))
    process_data.update(req.overrides)

    # 2. Configurar script de post-proceso nativo en OrcaSlicer si se indicó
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

    # 3. Ejecutar OrcaSlicer CLI en entorno virtual Xvfb
    cmd = [
        "xvfb-run", "-a", ORCA_BIN,
        "--slice", "0",
        "--load-settings", f"{printer_path};{custom_process_file}",
        "--load-filaments", str(filament_path),
        "--output", req.output_gcode_path,
        req.model_path
    ]

    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0 or not os.path.exists(req.output_gcode_path):
        raise HTTPException(status_code=500, detail=f"Error laminando: {result.stderr}")

    return {
        "status": "success",
        "job_id": job_id,
        "gcode_path": req.output_gcode_path,
        "applied_overrides": req.overrides
    }
