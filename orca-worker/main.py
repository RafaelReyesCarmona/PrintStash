import json, os, subprocess, uuid
from pathlib import Path
from typing import Any, Dict, List, Optional
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import shutil

app = FastAPI(title="PrintStash OrcaSlicer Worker")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PROFILES_DIR = Path("/opt/profiles-db")
CUSTOM_PROFILES_DIR = Path("/data/custom_profiles")
ORCA_BIN = "/opt/orcaslicer-bin/AppRun"
TEMP_DIR = Path("/tmp/orca_jobs")

TEMP_DIR.mkdir(parents=True, exist_ok=True)
(CUSTOM_PROFILES_DIR / "filament").mkdir(parents=True, exist_ok=True)
(CUSTOM_PROFILES_DIR / "process").mkdir(parents=True, exist_ok=True)

_PROFILES_CACHE: Optional[Dict[str, List[Dict[str, Any]]]] = None


class SliceRequest(BaseModel):
    model_path: str
    output_gcode_path: str
    printer_profile: str
    filament_profile: str
    process_profile: str
    overrides: Dict[str, Any] = {}
    post_process_script: Optional[str] = None


class InspectProfileRequest(BaseModel):
    printer_profile: str
    filament_profile: str
    process_profile: str


class SaveCustomProfileRequest(BaseModel):
    category: str
    name: str
    base_profile: str
    overrides: Dict[str, Any]


def build_profiles_cache(force: bool = False) -> Dict[str, List[Dict[str, Any]]]:
    global _PROFILES_CACHE
    if _PROFILES_CACHE is not None and not force:
        return _PROFILES_CACHE

    printers, filaments, processes = [], [], []
    roots = [PROFILES_DIR / "profiles" / "orcaslicer", CUSTOM_PROFILES_DIR]

    for root in roots:
        if not root.exists():
            continue
        is_custom = (root == CUSTOM_PROFILES_DIR)
        for p in root.rglob("*.json"):
            if any(part.startswith("_") for part in p.parts):
                continue
            try:
                raw = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue

            if raw.get("instantiation") == "false":
                continue

            rel = f"custom/{p.relative_to(CUSTOM_PROFILES_DIR)}" if is_custom else str(p.relative_to(PROFILES_DIR))
            rel = rel.replace("\\", "/")
            parts = rel.split("/")
            brand = "Custom" if is_custom else (parts[2] if len(parts) > 2 else "Generic")

            item = {
                "id": rel,
                "name": raw.get("name", p.stem),
                "brand": brand,
                "is_custom": is_custom,
                "compatible_printers": raw.get("compatible_printers", []),
            }

            if "/machine/" in rel:
                printers.append(item)
            elif "/filament/" in rel or rel.startswith("custom/filament/"):
                filaments.append(item)
            elif "/process/" in rel or "/print/" in rel or rel.startswith("custom/process/"):
                processes.append(item)

    _PROFILES_CACHE = {
        "printers": sorted(printers, key=lambda x: (x["brand"], x["name"])),
        "filaments": sorted(filaments, key=lambda x: (x["brand"], x["name"])),
        "processes": sorted(processes, key=lambda x: (x["brand"], x["name"])),
    }
    return _PROFILES_CACHE


def resolve_inherited_profile(profile_rel_path: str) -> Dict[str, Any]:
    target_path = PROFILES_DIR / profile_rel_path
    if not target_path.exists():
        raise FileNotFoundError(f"Perfil no encontrado: {profile_rel_path}")

    brand_dir = target_path.parent.parent
    data = json.loads(target_path.read_text(encoding="utf-8"))

    parent_name = data.get("inherits")
    if parent_name:
        candidates = list(brand_dir.rglob(f"{parent_name}.json"))
        if not candidates:
            candidates = list((PROFILES_DIR / "profiles" / "orcaslicer").rglob(f"{parent_name}.json"))
        if candidates:
            parent_rel = str(candidates[0].relative_to(PROFILES_DIR)).replace("\\", "/")
            merged = resolve_inherited_profile(parent_rel)
            merged.update(data)
            data = merged

    data.pop("inherits", None)
    return data


def resolve_any_profile(profile_rel_path: str) -> Dict[str, Any]:
    if profile_rel_path.startswith("custom/"):
        custom_path = CUSTOM_PROFILES_DIR / profile_rel_path.removeprefix("custom/")
        if not custom_path.exists():
            raise FileNotFoundError(f"Perfil personalizado no encontrado: {profile_rel_path}")
        return json.loads(custom_path.read_text(encoding="utf-8"))
    return resolve_inherited_profile(profile_rel_path)

EXCLUDED_PRESET_KEYS = {
    "inherits",
    "inherits_group",
    "compatible_printers",
    "compatible_printers_condition",
    "compatible_prints",
    "compatible_prints_condition",
    "compatible_machine_expression_group",
    "compatible_process_expression_group",
    "different_settings_to_system",
    "print_compatible_printers",
    "default_filament_profile",
    "default_print_profile",
    "instantiation",
}

def sanitize_orca_json(data: Dict[str, Any]) -> Dict[str, Any]:
    """Limpia valores None y claves de herencia/catálogo incompatibles con CLI."""
    cleaned: Dict[str, Any] = {}
    for k, v in data.items():
        if v is None or k in EXCLUDED_PRESET_KEYS:
            continue
        if isinstance(v, list):
            cleaned[k] = [str(item) for item in v if item is not None]
        elif isinstance(v, bool):
            cleaned[k] = "1" if v else "0"
        elif isinstance(v, (int, float)):
            cleaned[k] = str(v)
        else:
            cleaned[k] = v
    return cleaned


@app.get("/brands")
def list_brands():
    """Devuelve solo la lista de fabricantes disponibles (respuesta instantánea < 2KB)."""
    cache = build_profiles_cache()
    brands = sorted({p["brand"] for p in cache["printers"] if p["brand"] != "Custom"})
    return {"brands": brands}

@app.get("/profiles")
def list_profiles(brand: Optional[str] = Query(None), printer_name: Optional[str] = Query(None)):
    """Devuelve solo los perfiles de un fabricante (y compatibles con la impresora si se indica)."""
    cache = build_profiles_cache()
    
    # Si no se pasa marca, devolver solo el primer fabricante (ej. Bambu Lab o Anycubic) para no saturar el navegador
    if not brand:
        all_brands = sorted({p["brand"] for p in cache["printers"]})
        brand = "Bambu Lab" if "Bambu Lab" in all_brands else (all_brands[0] if all_brands else "")

    printers = [x for x in cache["printers"] if x["brand"] == brand or x["is_custom"]]
    filaments = [x for x in cache["filaments"] if x["brand"] == brand or x["brand"] == "Generic" or x["is_custom"]]
    processes = [x for x in cache["processes"] if x["brand"] == brand or x["is_custom"]]

    # Filtrado fino por modelo de impresora en el servidor
    if printer_name:
        # Extraer modelo base (ej: "Bambu Lab P1S 0.4 nozzle" -> "BBL P1S" o "P1S")
        model_tokens = [t for t in printer_name.replace("nozzle", "").split() if len(t) > 1 and t != brand]
        
        def matches_printer(item: Dict[str, Any]) -> bool:
            if item["is_custom"]:
                return True
            comp = item.get("compatible_printers", [])
            if comp:
                return printer_name in comp
            # Si compatible_printers está vacío, comprobar coincidencia en el nombre del perfil (ej. "@BBL P1S")
            if "@" in item["name"] and model_tokens:
                suffix = item["name"].split("@", 1)[1]
                return any(tok in suffix for tok in model_tokens)
            return True

        filaments = [f for f in filaments if matches_printer(f)]
        processes = [p for p in processes if matches_printer(p)]

    return {
        "brand": brand,
        "printers": printers,
        "filaments": filaments,
        "processes": processes,
    }



@app.post("/profiles/inspect")
def inspect_profiles(req: InspectProfileRequest):
    try:
        proc = resolve_any_profile(req.process_profile)
        fil = resolve_any_profile(req.filament_profile)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))

    keys_of_interest = [
        "layer_height", "initial_layer_print_height", "wall_loops", "top_shell_layers",
        "bottom_shell_layers", "sparse_infill_density", "sparse_infill_pattern",
        "outer_wall_speed", "inner_wall_speed", "sparse_infill_speed", "travel_speed",
        "enable_support", "support_type", "brim_type", "brim_width",
        "nozzle_temperature", "nozzle_temperature_initial_layer",
        "hot_plate_temp", "hot_plate_temp_initial_layer", "filament_flow_ratio",
    ]
    merged = {**proc, **fil}
    extracted = {
        k: (merged[k][0] if isinstance(merged[k], list) else merged[k])
        for k in keys_of_interest if k in merged
    }
    return {"values": extracted}


@app.post("/profiles/save")
def save_custom_profile(req: SaveCustomProfileRequest):
    if req.category not in ("filament", "process"):
        raise HTTPException(status_code=400, detail="Categoría inválida")

    try:
        base_data = resolve_any_profile(req.base_profile)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))

    base_data.update(req.overrides)
    base_data["name"] = req.name

    safe_filename = "".join(c if c.isalnum() or c in " _-@." else "_" for c in req.name).strip() + ".json"
    out_path = CUSTOM_PROFILES_DIR / req.category / safe_filename
    out_path.write_text(json.dumps(base_data, indent=2), encoding="utf-8")

    # Refrescar caché para que el nuevo perfil aparezca inmediatamente
    build_profiles_cache(force=True)

    return {
        "status": "saved",
        "id": f"custom/{req.category}/{safe_filename}",
        "name": req.name,
    }


@app.post("/slice")
def slice_model(req: SliceRequest):
    job_id = str(uuid.uuid4())
    job_dir = TEMP_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    try:
        printer_data = resolve_any_profile(req.printer_profile)
        filament_data = resolve_any_profile(req.filament_profile)
        process_data = resolve_any_profile(req.process_profile)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))

    filament_keys = {
        "nozzle_temperature", "nozzle_temperature_initial_layer",
        "hot_plate_temp", "hot_plate_temp_initial_layer", "filament_flow_ratio"
    }
    for k, v in req.overrides.items():
        if k in filament_keys:
            filament_data[k] = [str(v)] if isinstance(filament_data.get(k), list) else v
        else:
            process_data[k] = v

    if req.post_process_script:
        existing = process_data.get("post_process", [])
        if isinstance(existing, str):
            existing = [existing] if existing else []
        existing.append(req.post_process_script)
        process_data["post_process"] = existing

    # Metadatos obligatorios para que OrcaSlicer CLI valide los perfiles fusionados
    printer_data["type"] = "machine"
    printer_data["from"] = "User"
    printer_data["name"] = printer_data.get("name", "Custom Printer")
    # Asegurar diámetro de boquilla si el perfil base no lo incluyó
    if "nozzle_diameter" not in printer_data:
        printer_data["nozzle_diameter"] = ["0.4"]

    filament_data["type"] = "filament"
    filament_data["from"] = "User"
    filament_data["name"] = filament_data.get("name", "Custom Filament")

    process_data["type"] = "process"
    process_data["from"] = "User"
    process_data["name"] = process_data.get("name", "Custom Process")

    merged_printer = job_dir / "printer.json"
    merged_filament = job_dir / "filament.json"
    merged_process = job_dir / "process.json"

    printer_data = sanitize_orca_json(printer_data)
    filament_data = sanitize_orca_json(filament_data)
    process_data = sanitize_orca_json(process_data)

    # Forzar G92 E0 siempre en los gcodes de cambio de capa para evitar error -51 con extrusión relativa
    for gcode_key in ("before_layer_change_gcode", "layer_gcode"):
        cur_gcode = str(printer_data.get(gcode_key, ""))
        if "G92 E0" not in cur_gcode:
            printer_data[gcode_key] = (cur_gcode + "\nG92 E0").strip()

    merged_printer.write_text(json.dumps(printer_data, indent=2), encoding="utf-8")
    merged_filament.write_text(json.dumps(filament_data, indent=2), encoding="utf-8")
    merged_process.write_text(json.dumps(process_data, indent=2), encoding="utf-8")

    job_out_dir = job_dir / "out"
    job_out_dir.mkdir(parents=True, exist_ok=True)

    orca_data_dir = job_dir / "datadir"
    orca_data_dir.mkdir(parents=True, exist_ok=True)
    orca_log_file = job_dir / "orca.log"

    cmd = [
        "xvfb-run", "-a", ORCA_BIN,
        "--datadir", str(orca_data_dir),
        "--logfile", str(orca_log_file),
        "--debug", "4",
        "--no-check",
        "--allow-newer-file",
        "--ensure-on-bed",
        "--arrange", "1",
        "--slice", "0",
        "--export-statistics",
        "--load-settings", f"{merged_printer};{merged_process}",
        "--load-filaments", str(merged_filament),
        "--before-layer-change-gcode", printer_data["before_layer_change_gcode"],
        "--outputdir", str(job_out_dir),
        req.model_path,
    ]

    result = subprocess.run(cmd, capture_output=True, text=True)
    generated_gcodes = list(job_out_dir.glob("*.gcode"))

    if result.returncode != 0 or not generated_gcodes:
        log_content = orca_log_file.read_text(encoding="utf-8", errors="ignore")[-1500:] if orca_log_file.exists() else ""
        raise HTTPException(
            status_code=500,
            detail=f"CLI code {result.returncode} | LOG: {log_content} | STDOUT: {result.stdout}",
        )


    # Mover el G-code resultante a la ruta final solicitada por PrintStash
    os.makedirs(os.path.dirname(req.output_gcode_path), exist_ok=True)
    shutil.move(str(generated_gcodes[0]), req.output_gcode_path)

    # Si OrcaSlicer generó estadísticas JSON (tiempo de impresión, gramos de filamento), leerlas
    stats = {}
    stat_files = list(job_out_dir.glob("*.statistics.json"))
    if stat_files:
        try:
            stats = json.loads(stat_files[0].read_text(encoding="utf-8"))
        except Exception:
            pass

    return {
        "status": "success",
        "job_id": job_id,
        "gcode_path": req.output_gcode_path,
        "statistics": stats,
    }

