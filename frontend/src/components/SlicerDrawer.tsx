"use client";

import React, { useEffect, useMemo, useState } from "react";

interface SlicerDrawerProps {
  fileId: number;
}

interface InstalledPrinterPreset {
  id: string;
  name: string;
  brand: string;
  printerProfile: string;
  filamentProfile: string;
  processProfile: string;
  overrides: Record<string, string>;
}

const DEFAULT_OVERRIDES: Record<string, string> = {
  layer_height: "0.20",
  initial_layer_print_height: "0.20",
  wall_loops: "3",
  top_shell_layers: "4",
  bottom_shell_layers: "3",
  seam_position: "aligned",
  sparse_infill_density: "15%",
  sparse_infill_pattern: "gyroid",
  outer_wall_speed: "120",
  inner_wall_speed: "200",
  sparse_infill_speed: "250",
  travel_speed: "400",
  nozzle_temperature: "215",
  bed_temperature: "60",
  filament_flow_ratio: "0.98",
  enable_support: "0",
  support_type: "normal(auto)",
  support_threshold_angle: "30",
  brim_type: "no_brim",
  brim_width: "5",
};

const STORAGE_KEY = "printstash.orca.installed_printers.v1";

// Helper para extraer fabricante y nombre limpio de "profiles/orcaslicer/<Marca>/<tipo>/<Nombre>.json"
function parseProfilePath(relPath: string) {
  const parts = relPath.split("/");
  const brand = parts.length >= 4 ? parts[2] : "Genérico";
  const fileName = parts[parts.length - 1]?.replace(/\.json$/i, "") || relPath;
  return { brand, label: fileName, raw: relPath };
}

export const SlicerDrawer: React.FC<SlicerDrawerProps> = ({ fileId }) => {
  const [rawPrinters, setRawPrinters] = useState<string[]>([]);
  const [rawFilaments, setRawFilaments] = useState<string[]>([]);
  const [rawProcesses, setRawProcesses] = useState<string[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(true);

  // Impresoras instaladas por el usuario
  const [savedPresets, setSavedPresets] = useState<InstalledPrinterPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [newPresetName, setNewPresetName] = useState<string>("");

  // Selección jerárquica: Fabricante -> Máquina -> Filamento / Proceso
  const [selectedBrand, setSelectedBrand] = useState<string>("");
  const [printer, setPrinter] = useState<string>("");
  const [filament, setFilament] = useState<string>("");
  const [process, setProcess] = useState<string>("");
  const [overrides, setOverrides] = useState<Record<string, string>>(DEFAULT_OVERRIDES);

  const [activeTab, setActiveTab] = useState<"quality" | "infill" | "speed" | "temp" | "support">("quality");
  const [slicing, setSlicing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultGcode, setResultGcode] = useState<string | null>(null);

  const applyPreset = (preset: InstalledPrinterPreset) => {
    setSelectedPresetId(preset.id);
    setSelectedBrand(preset.brand);
    setPrinter(preset.printerProfile);
    setFilament(preset.filamentProfile);
    setProcess(preset.processProfile);
    setOverrides({ ...DEFAULT_OVERRIDES, ...preset.overrides });
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed: InstalledPrinterPreset[] = JSON.parse(raw);
        setSavedPresets(parsed);
        if (parsed.length > 0) applyPreset(parsed[0]);
      }
    } catch (e) {
      console.error("Error leyendo presets guardados", e);
    }
  }, []);

  useEffect(() => {
    async function fetchProfiles() {
      setLoadingProfiles(true);
      try {
        // NOTA: Usa "/api/v1/slicer/profiles" cuando el backend de PrintStash tenga el router activo
        const res = await fetch("/api/v1/slicer/profiles");
        //const res = await fetch("http://localhost:8001/profiles");
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        setRawPrinters(data.printers || []);
        setRawFilaments(data.filaments || []);
        setRawProcesses(data.processes || []);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMsg(`No se pudieron cargar los perfiles: ${message}`);
      } finally {
        setLoadingProfiles(false);
      }
    }
    void fetchProfiles();
  }, []);

  // Lista única de fabricantes disponibles
  const brands = useMemo(() => {
    const set = new Set<string>();
    rawPrinters.forEach((p) => set.add(parseProfilePath(p).brand));
    return Array.from(set).sort();
  }, [rawPrinters]);

  // Seleccionar primer fabricante por defecto si no hay ninguno
  useEffect(() => {
    if (!selectedBrand && brands.length > 0) {
      setSelectedBrand(brands[0]);
    }
  }, [brands, selectedBrand]);

  // Impresoras filtradas por el fabricante elegido
  const filteredPrinters = useMemo(() => {
    return rawPrinters
      .map(parseProfilePath)
      .filter((p) => p.brand === selectedBrand);
  }, [rawPrinters, selectedBrand]);

  // Filamentos compatibles con el fabricante seleccionado
  const filteredFilaments = useMemo(() => {
    return rawFilaments
      .map(parseProfilePath)
      .filter((f) => f.brand === selectedBrand);
  }, [rawFilaments, selectedBrand]);

  // Procesos compatibles con el fabricante seleccionado
  const filteredProcesses = useMemo(() => {
    return rawProcesses
      .map(parseProfilePath)
      .filter((pr) => pr.brand === selectedBrand);
  }, [rawProcesses, selectedBrand]);

  // Al cambiar de fabricante manualmente (sin preset), seleccionar primera máquina/filamento/proceso válidos
  const handleBrandChange = (brand: string) => {
    setSelectedPresetId("");
    setSelectedBrand(brand);
    const firstP = rawPrinters.map(parseProfilePath).find((p) => p.brand === brand);
    const firstF = rawFilaments.map(parseProfilePath).find((f) => f.brand === brand);
    const firstPr = rawProcesses.map(parseProfilePath).find((pr) => pr.brand === brand);
    setPrinter(firstP ? firstP.raw : "");
    setFilament(firstF ? firstF.raw : "");
    setProcess(firstPr ? firstPr.raw : "");
  };

  const handleSavePreset = () => {
    const fallbackName = parseProfilePath(printer).label || "Mi Impresora";
    const name = newPresetName.trim() || fallbackName;
    const presetId = selectedPresetId || crypto.randomUUID();

    const newPreset: InstalledPrinterPreset = {
      id: presetId,
      name,
      brand: selectedBrand,
      printerProfile: printer,
      filamentProfile: filament,
      processProfile: process,
      overrides,
    };

    const updated = selectedPresetId
      ? savedPresets.map((p) => (p.id === selectedPresetId ? newPreset : p))
      : [...savedPresets, newPreset];

    setSavedPresets(updated);
    setSelectedPresetId(presetId);
    setNewPresetName("");
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  };

  const handleDeletePreset = (id: string) => {
    const updated = savedPresets.filter((p) => p.id !== id);
    setSavedPresets(updated);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    if (selectedPresetId === id) setSelectedPresetId("");
  };

  const handleOverrideChange = (key: string, value: string) => {
    setOverrides((prev) => ({ ...prev, [key]: value }));
  };

  const handleSlice = async () => {
    setSlicing(true);
    setErrorMsg(null);
    setResultGcode(null);
    try {
      const res = await fetch(`/api/v1/slicer/files/${fileId}/slice`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          printer_profile: printer,
          filament_profile: filament,
          process_profile: process,
          overrides,
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(errText || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setResultGcode(data.gcode_path);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Error desconocido al laminar";
      setErrorMsg(message);
    } finally {
      setSlicing(false);
    }
  };

  return (
    <div className="p-5 space-y-5 text-sm">
      <div className="border-b pb-3">
        <h3 className="font-bold text-lg">OrcaSlicer Web — Laminado y Ajuste Fino</h3>
        <p className="text-xs text-muted-foreground">Archivo ID #{fileId}</p>
      </div>

      {/* BLOQUE 1: MIS IMPRESORAS INSTALADAS */}
      <div className="p-3 rounded-md border bg-muted/30 space-y-3">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-xs uppercase tracking-wider">
            Mis Impresoras Instaladas
          </span>
          {selectedPresetId && (
            <button
              type="button"
              onClick={() => handleDeletePreset(selectedPresetId)}
              className="text-xs text-red-500 hover:underline"
            >
              Eliminar seleccionada
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <select
            value={selectedPresetId}
            onChange={(e) => {
              const found = savedPresets.find((p) => p.id === e.target.value);
              if (found) applyPreset(found);
              else setSelectedPresetId("");
            }}
            className="border rounded p-2 bg-background w-full"
          >
            <option value="">-- Nueva configuración personalizada --</option>
            {savedPresets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.brand})
              </option>
            ))}
          </select>

          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Nombre (ej. Mi P1S PLA)"
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
              className="border rounded p-2 bg-background flex-1"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              className="bg-slate-700 hover:bg-slate-800 text-white px-3 py-2 rounded text-xs font-medium whitespace-nowrap"
            >
              {selectedPresetId ? "Actualizar" : "Guardar impresora"}
            </button>
          </div>
        </div>
      </div>

      {/* BLOQUE 2: SELECCIÓN JERÁRQUICA POR FABRICANTE */}
      {loadingProfiles ? (
        <p className="text-xs text-muted-foreground">Cargando perfiles desde orca-worker...</p>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">1. Fabricante / Marca</label>
              <select
                value={selectedBrand}
                onChange={(e) => handleBrandChange(e.target.value)}
                className="border rounded p-2 bg-background w-full"
              >
                {brands.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">2. Modelo de Impresora</label>
              <select
                value={printer}
                onChange={(e) => setPrinter(e.target.value)}
                className="border rounded p-2 bg-background w-full"
              >
                {filteredPrinters.map((item) => (
                  <option key={item.raw} value={item.raw}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">
                3. Filamento compatible ({filteredFilaments.length})
              </label>
              <select
                value={filament}
                onChange={(e) => setFilament(e.target.value)}
                className="border rounded p-2 bg-background w-full"
              >
                {filteredFilaments.map((item) => (
                  <option key={item.raw} value={item.raw}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                4. Proceso / Calidad ({filteredProcesses.length})
              </label>
              <select
                value={process}
                onChange={(e) => setProcess(e.target.value)}
                className="border rounded p-2 bg-background w-full"
              >
                {filteredProcesses.map((item) => (
                  <option key={item.raw} value={item.raw}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}
      {/* BLOQUE 3: PESTAÑAS DE AJUSTE FINO */}
      <div className="border rounded-md overflow-hidden">
        <div className="flex border-b bg-muted/40 text-xs font-medium overflow-x-auto">
          {[
            { id: "quality", label: "Calidad y Paredes" },
            { id: "infill", label: "Relleno" },
            { id: "speed", label: "Velocidad" },
            { id: "temp", label: "Temp. y Flujo" },
            { id: "support", label: "Soportes / Brim" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`px-3 py-2 flex-1 text-center transition-colors ${
                activeTab === tab.id
                  ? "bg-background border-b-2 border-emerald-600 font-bold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-4 grid grid-cols-2 gap-3 bg-background">
          {activeTab === "quality" && (
            <>
              <label className="block">
                <span className="text-xs text-muted-foreground">Altura de capa (mm)</span>
                <input
                  type="text"
                  value={overrides.layer_height}
                  onChange={(e) => handleOverrideChange("layer_height", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Altura 1.ª capa (mm)</span>
                <input
                  type="text"
                  value={overrides.initial_layer_print_height}
                  onChange={(e) => handleOverrideChange("initial_layer_print_height", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Perímetros (paredes)</span>
                <input
                  type="number"
                  value={overrides.wall_loops}
                  onChange={(e) => handleOverrideChange("wall_loops", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Posición costura (Seam)</span>
                <select
                  value={overrides.seam_position}
                  onChange={(e) => handleOverrideChange("seam_position", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1 bg-background"
                >
                  <option value="aligned">Alineada (Aligned)</option>
                  <option value="nearest">Más cercana (Nearest)</option>
                  <option value="back">Trasera (Back)</option>
                  <option value="random">Aleatoria (Random)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Capas sólidas superiores</span>
                <input
                  type="number"
                  value={overrides.top_shell_layers}
                  onChange={(e) => handleOverrideChange("top_shell_layers", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Capas sólidas inferiores</span>
                <input
                  type="number"
                  value={overrides.bottom_shell_layers}
                  onChange={(e) => handleOverrideChange("bottom_shell_layers", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
            </>
          )}

          {activeTab === "infill" && (
            <>
              <label className="block">
                <span className="text-xs text-muted-foreground">Densidad de relleno</span>
                <input
                  type="text"
                  value={overrides.sparse_infill_density}
                  onChange={(e) => handleOverrideChange("sparse_infill_density", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Patrón de relleno</span>
                <select
                  value={overrides.sparse_infill_pattern}
                  onChange={(e) => handleOverrideChange("sparse_infill_pattern", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1 bg-background"
                >
                  <option value="gyroid">Gyroid</option>
                  <option value="grid">Grid</option>
                  <option value="cubic">Cubic</option>
                  <option value="adaptivecubic">Adaptive Cubic</option>
                  <option value="rectilinear">Rectilinear</option>
                  <option value="triangles">Triangles</option>
                </select>
              </label>
            </>
          )}

          {activeTab === "speed" && (
            <>
              <label className="block">
                <span className="text-xs text-muted-foreground">Pared exterior (mm/s)</span>
                <input
                  type="number"
                  value={overrides.outer_wall_speed}
                  onChange={(e) => handleOverrideChange("outer_wall_speed", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Pared interior (mm/s)</span>
                <input
                  type="number"
                  value={overrides.inner_wall_speed}
                  onChange={(e) => handleOverrideChange("inner_wall_speed", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Relleno (mm/s)</span>
                <input
                  type="number"
                  value={overrides.sparse_infill_speed}
                  onChange={(e) => handleOverrideChange("sparse_infill_speed", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Desplazamiento (mm/s)</span>
                <input
                  type="number"
                  value={overrides.travel_speed}
                  onChange={(e) => handleOverrideChange("travel_speed", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
            </>
          )}

          {activeTab === "temp" && (
            <>
              <label className="block">
                <span className="text-xs text-muted-foreground">Temp. Boquilla (°C)</span>
                <input
                  type="number"
                  value={overrides.nozzle_temperature}
                  onChange={(e) => handleOverrideChange("nozzle_temperature", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Temp. Cama (°C)</span>
                <input
                  type="number"
                  value={overrides.bed_temperature}
                  onChange={(e) => handleOverrideChange("bed_temperature", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Ratio de flujo (Flow)</span>
                <input
                  type="text"
                  value={overrides.filament_flow_ratio}
                  onChange={(e) => handleOverrideChange("filament_flow_ratio", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
            </>
          )}

          {activeTab === "support" && (
            <>
              <label className="block">
                <span className="text-xs text-muted-foreground">Soportes</span>
                <select
                  value={overrides.enable_support}
                  onChange={(e) => handleOverrideChange("enable_support", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1 bg-background"
                >
                  <option value="0">Desactivados</option>
                  <option value="1">Activados</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Tipo de soporte</span>
                <select
                  value={overrides.support_type}
                  onChange={(e) => handleOverrideChange("support_type", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1 bg-background"
                >
                  <option value="normal(auto)">Normal (Auto)</option>
                  <option value="tree(auto)">Árbol (Tree Auto)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Ángulo umbral (°)</span>
                <input
                  type="number"
                  value={overrides.support_threshold_angle}
                  onChange={(e) => handleOverrideChange("support_threshold_angle", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Tipo de Brim</span>
                <select
                  value={overrides.brim_type}
                  onChange={(e) => handleOverrideChange("brim_type", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1 bg-background"
                >
                  <option value="no_brim">Sin Brim</option>
                  <option value="outer_only">Solo exterior (Outer only)</option>
                  <option value="inner_only">Solo interior (Inner only)</option>
                  <option value="outer_and_inner">Exterior e interior</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">Ancho de Brim (mm)</span>
                <input
                  type="number"
                  value={overrides.brim_width}
                  onChange={(e) => handleOverrideChange("brim_width", e.target.value)}
                  className="border rounded p-1.5 w-full mt-1"
                />
              </label>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded bg-red-500/10 border border-red-500/40 text-red-600 dark:text-red-400 text-xs">
          <strong>Error:</strong> {errorMsg}
        </div>
      )}

      {resultGcode && (
        <div className="p-3 rounded bg-emerald-500/10 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs">
          <strong>Laminado completado:</strong> {resultGcode}
        </div>
      )}

      <div className="flex justify-end pt-2 border-t">
        <button
          type="button"
          onClick={handleSlice}
          disabled={slicing || !printer}
          className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-5 py-2 rounded font-medium"
        >
          {slicing ? "Laminando en servidor..." : "Generar G-code"}
        </button>
      </div>
    </div>
  );
};