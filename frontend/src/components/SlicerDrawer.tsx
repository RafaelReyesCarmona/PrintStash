"use client";

import React, { useEffect, useState } from "react";
import { GcodeViewer } from "./GcodeViewer";

interface SlicerDrawerProps {
  fileId: number;
  modelId?: string;
}

interface ProfileItem {
  id: string;
  name: string;
  brand: string;
  is_custom?: boolean;
  compatible_printers?: string[];
}

interface InstalledPrinterPreset {
  id: string;
  name: string;
  brand: string;
  printerProfile: string;
  printerName?: string;
  filamentProfile: string;
  filamentName?: string;
  processProfile: string;
  processName?: string;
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
  hot_plate_temp: "60",
  filament_flow_ratio: "0.98",
  enable_support: "0",
  support_type: "normal(auto)",
  support_threshold_angle: "30",
  brim_type: "no_brim",
  brim_width: "5",
};

const STORAGE_KEY = "printstash.orca.installed_printers.v1";

export const SlicerDrawer: React.FC<SlicerDrawerProps> = ({ fileId, modelId = "model" }) => {
  const [brands, setBrands] = useState<string[]>([]);
  const [printers, setPrinters] = useState<ProfileItem[]>([]);
  const [filaments, setFilaments] = useState<ProfileItem[]>([]);
  const [processes, setProcesses] = useState<ProfileItem[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);

  // Impresoras instaladas por el usuario
  const [savedPresets, setSavedPresets] = useState<InstalledPrinterPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [newPresetName, setNewPresetName] = useState<string>("");

  // Selección jerárquica: Fabricante -> Máquina -> Filamento / Proceso
  const [selectedBrand, setSelectedBrand] = useState<string>("");
  const [printer, setPrinter] = useState<string>("");
  const [filament, setFilament] = useState<string>("");
  const [process, setProcess] = useState<string>("");

  // Valores iniciales del perfil seleccionado vs valores editados por el usuario
  const [initialOverrides, setInitialOverrides] = useState<Record<string, string>>(DEFAULT_OVERRIDES);
  const [overrides, setOverrides] = useState<Record<string, string>>(DEFAULT_OVERRIDES);

  // Estado para guardar nuevo proceso modificado
  const [newProcessName, setNewProcessName] = useState<string>("");
  const [savingProcess, setSavingProcess] = useState(false);

  // Modal para añadir nuevo filamento
  const [showFilamentModal, setShowFilamentModal] = useState(false);
  const [newFilName, setNewFilName] = useState("");
  const [newFilBase, setNewFilBase] = useState("");
  const [newFilNozzleTemp, setNewFilNozzleTemp] = useState("215");
  const [newFilBedTemp, setNewFilBedTemp] = useState("60");
  const [newFilFlow, setNewFilFlow] = useState("0.98");
  const [savingFilament, setSavingFilament] = useState(false);

  const [activeTab, setActiveTab] = useState<"quality" | "infill" | "speed" | "temp" | "support">("quality");
  const [slicing, setSlicing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [resultGcode, setResultGcode] = useState<string | null>(null);

  // Split-button tipo OrcaSlicer (Descargar / Adjuntar a PrintStash)
  const [postSliceAction, setPostSliceAction] = useState<"download" | "attach">("download");
  const [showActionMenu, setShowActionMenu] = useState(false);
  const [attaching, setAttaching] = useState(false);

  // Detectar si algún parámetro cambió respecto al perfil cargado
  const isDirty = JSON.stringify(overrides) !== JSON.stringify(initialOverrides);

  const [isAddingNewPrinter, setIsAddingNewPrinter] = useState(false);

  const applyPreset = (preset: InstalledPrinterPreset) => {
    const inferredBrand =
      preset.brand ||
      (preset.printerProfile.split("/").length >= 4
        ? preset.printerProfile.split("/")[2]
        : "Genérico");

    setIsAddingNewPrinter(false);
    setSelectedPresetId(preset.id);
    setSelectedBrand(inferredBrand);
    setBrands((prev) => (prev.includes(inferredBrand) ? prev : [inferredBrand, ...prev]));
    setPrinter(preset.printerProfile);
    setFilament(preset.filamentProfile);
    setProcess(preset.processProfile);

    // Poblar opciones mínimas al instante para que no salga vacío ni espere al servidor
    setPrinters([{ id: preset.printerProfile, name: preset.printerName || preset.name, brand: inferredBrand }]);
    setFilaments([{ id: preset.filamentProfile, name: preset.filamentName || preset.filamentProfile.split("/").pop() || "Filamento", brand: inferredBrand }]);
    setProcesses([{ id: preset.processProfile, name: preset.processName || preset.processProfile.split("/").pop() || "Proceso", brand: inferredBrand }]);

    const mergedOv = { ...DEFAULT_OVERRIDES, ...preset.overrides };
    setOverrides(mergedOv);
    setInitialOverrides(mergedOv);
  };

  // 1. Cargar presets guardados en localStorage al abrir (respuesta instantánea)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed: InstalledPrinterPreset[] = JSON.parse(raw);
        setSavedPresets(parsed);
        if (parsed.length > 0) {
          applyPreset(parsed[0]);
          return;
        }
      }
    } catch (e) {
      console.error("Error leyendo presets guardados", e);
    }
    // Si no hay impresoras instaladas, activar modo añadir nueva y cargar catálogo
    setIsAddingNewPrinter(true);
  }, []);

  // 2. Cargar fabricantes solo cuando se está añadiendo o editando una impresora nueva
  useEffect(() => {
    if (!isAddingNewPrinter) return;
    async function fetchBrands() {
      setLoadingProfiles(true);
      try {
        const res = await fetch("/api/v1/slicer/brands");
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        const list: string[] = data.brands || [];
        setBrands(list);
        if (!selectedBrand && list.length > 0) {
          setSelectedBrand(list.includes("Bambu Lab") ? "Bambu Lab" : list[0]);
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMsg(`No se pudieron cargar los fabricantes: ${message}`);
      } finally {
        setLoadingProfiles(false);
      }
    }
    void fetchBrands();
  }, [isAddingNewPrinter]);

  // 3. Cargar máquinas al cambiar de fabricante en modo nueva impresora
  useEffect(() => {
    if (!isAddingNewPrinter || !selectedBrand) return;
    async function fetchBrandPrinters() {
      setLoadingProfiles(true);
      setErrorMsg(null);
      try {
        const res = await fetch(`/api/v1/slicer/profiles?brand=${encodeURIComponent(selectedBrand)}`);
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        const pList: ProfileItem[] = data.printers || [];
        setPrinters(pList);
        setFilaments(data.filaments || []);
        setProcesses(data.processes || []);

        if (pList.length > 0 && !pList.some((p) => p.id === printer)) {
          setPrinter(pList[0].id);
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setErrorMsg(`Error cargando perfiles de ${selectedBrand}: ${message}`);
      } finally {
        setLoadingProfiles(false);
      }
    }
    void fetchBrandPrinters();
  }, [selectedBrand, isAddingNewPrinter]);

  // 4. Filtrar filamentos y procesos compatibles al cambiar el modelo de impresora
  useEffect(() => {
    if (!isAddingNewPrinter || !selectedBrand || !printer) return;
    const printerObj = printers.find((p) => p.id === printer);
    if (!printerObj) return;

    async function fetchCompatibleProfiles() {
      setLoadingProfiles(true);
      try {
        const url = `/api/v1/slicer/profiles?brand=${encodeURIComponent(selectedBrand)}&printer_name=${encodeURIComponent(printerObj!.name)}`;
        const res = await fetch(url);
        if (!res.ok) return;
        const data = await res.json();
        const fList: ProfileItem[] = data.filaments || [];
        const prList: ProfileItem[] = data.processes || [];
        setFilaments(fList);
        setProcesses(prList);

        if (fList.length > 0 && !fList.some((f) => f.id === filament)) {
          setFilament(fList[0].id);
        }
        if (prList.length > 0 && !prList.some((pr) => pr.id === process)) {
          setProcess(prList[0].id);
        }
      } catch (e) {
        console.error("Error filtrando compatibles", e);
      } finally {
        setLoadingProfiles(false);
      }
    }
    void fetchCompatibleProfiles();
  }, [printer, isAddingNewPrinter]);

  // 5. Auto-rellenar los valores reales del perfil cuando el usuario cambia impresora, filamento o proceso
  useEffect(() => {
    if (!isAddingNewPrinter || !printer || !filament || !process) return;
    async function inspectSelectedProfiles() {
      try {
        const res = await fetch("/api/v1/slicer/profiles/inspect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            printer_profile: printer,
            filament_profile: filament,
            process_profile: process,
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        const vals = data.values || {};
        const merged: Record<string, string> = { ...DEFAULT_OVERRIDES };
        for (const [k, v] of Object.entries(vals)) {
          if (v !== undefined && v !== null) merged[k] = String(v);
        }
        setInitialOverrides(merged);
        setOverrides(merged);
      } catch (e) {
        console.error("Error inspeccionando parámetros del perfil", e);
      }
    }
    void inspectSelectedProfiles();
  }, [printer, filament, process, isAddingNewPrinter]);

  const handleSavePreset = () => {
    const printerObj = printers.find((p) => p.id === printer);
    const filamentObj = filaments.find((f) => f.id === filament);
    const processObj = processes.find((pr) => pr.id === process);

    const name = newPresetName.trim() || printerObj?.name || "Mi Impresora";
    const presetId = selectedPresetId || crypto.randomUUID();

    const newPreset: InstalledPrinterPreset = {
      id: presetId,
      name,
      brand: selectedBrand,
      printerProfile: printer,
      printerName: printerObj?.name || name,
      filamentProfile: filament,
      filamentName: filamentObj?.name,
      processProfile: process,
      processName: processObj?.name,
      overrides,
    };

    const updated = selectedPresetId
      ? savedPresets.map((p) => (p.id === selectedPresetId ? newPreset : p))
      : [...savedPresets, newPreset];

    setSavedPresets(updated);
    setSelectedPresetId(presetId);
    setNewPresetName("");
    setIsAddingNewPrinter(false);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    setSuccessMsg(`Impresora "${name}" guardada.`);
  };

  const handleDeletePreset = (id: string) => {
    const updated = savedPresets.filter((p) => p.id !== id);
    setSavedPresets(updated);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    if (selectedPresetId === id) setSelectedPresetId("");
  };

  const handleSaveCustomProcess = async () => {
    if (!newProcessName.trim()) {
      setErrorMsg("Escribe un nombre para el nuevo perfil de Proceso / Calidad.");
      return;
    }
    setSavingProcess(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/slicer/profiles/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "process",
          name: newProcessName.trim(),
          base_profile: process,
          overrides,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const saved = await res.json();

      setProcesses((prev) => [
        { id: saved.id, name: saved.name, brand: "Custom", is_custom: true },
        ...prev,
      ]);
      setProcess(saved.id);
      setInitialOverrides(overrides);
      setNewProcessName("");
      setSuccessMsg(`Perfil de proceso "${saved.name}" guardado correctamente.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Error guardando perfil de proceso");
    } finally {
      setSavingProcess(false);
    }
  };

  const handleCreateFilament = async () => {
    if (!newFilName.trim() || !newFilBase) {
      setErrorMsg("Indica el nombre y el filamento base.");
      return;
    }
    setSavingFilament(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/slicer/profiles/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "filament",
          name: newFilName.trim(),
          base_profile: newFilBase,
          overrides: {
            nozzle_temperature: [newFilNozzleTemp],
            nozzle_temperature_initial_layer: [newFilNozzleTemp],
            hot_plate_temp: [newFilBedTemp],
            hot_plate_temp_initial_layer: [newFilBedTemp],
            filament_flow_ratio: [newFilFlow],
          },
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const saved = await res.json();

      setFilaments((prev) => [
        { id: saved.id, name: saved.name, brand: "Custom", is_custom: true },
        ...prev,
      ]);
      setFilament(saved.id);
      setShowFilamentModal(false);
      setNewFilName("");
      setSuccessMsg(`Filamento "${saved.name}" añadido y seleccionado.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Error creando filamento");
    } finally {
      setSavingFilament(false);
    }
  };

  const handleOverrideChange = (key: string, value: string) => {
    setOverrides((prev) => ({ ...prev, [key]: value }));
  };

  const handleSlice = async () => {
    setSlicing(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setResultGcode(null);
    try {
      const res = await fetch(`/api/v1/slicer/models/${modelId}/slice`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file_id: fileId,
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
      setResultGcode(data.gcode_staging_path || data.gcode_path);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Error desconocido al laminar";
      setErrorMsg(message);
    } finally {
      setSlicing(false);
    }
  };

  const stagedFilename = resultGcode ? resultGcode.split("/").pop() || "" : "";
  const gcodeUrl = stagedFilename
    ? `/api/v1/slicer/staging/${encodeURIComponent(stagedFilename)}`
    : "";

  const handleDownloadGcode = () => {
    if (!gcodeUrl) return;
    const a = document.createElement("a");
    a.href = gcodeUrl;
    a.download = stagedFilename || `model_${fileId}.gcode`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleAttachToModel = async () => {
    if (!resultGcode) return;
    setAttaching(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const printerLabel =
        printer.split("/").pop()?.replace(".json", "") || "OrcaSlicer";
      const res = await fetch(`/api/v1/slicer/files/${fileId}/attach`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gcode_staging_path: resultGcode,
          custom_name: `${printerLabel}_${stagedFilename}`,
        }),
      });
      if (!res.ok) {
        throw new Error(await res.text());
      }
      setSuccessMsg("G-code adjuntado correctamente a la ficha del modelo en PrintStash.");
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error adjuntando G-code al modelo"
      );
    } finally {
      setAttaching(false);
    }
  };

  return (
    <div className="p-5 space-y-5 text-sm">
      <div className="border-b pb-3">
        <h3 className="font-bold text-lg">OrcaSlicer Web — Laminado y Ajuste Fino</h3>
        <p className="text-xs text-muted-foreground">Archivo ID #{fileId}</p>
      </div>

      <div className={`grid gap-6 ${resultGcode ? "grid-cols-1 lg:grid-cols-12" : "grid-cols-1"}`}>
        {/* COLUMNA IZQUIERDA: PANEL COMPLETO ORIGINAL */}
        <div className={`${resultGcode ? "lg:col-span-6" : ""} space-y-5`}>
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
                  if (found) {
                    applyPreset(found);
                  } else {
                    setSelectedPresetId("");
                    setIsAddingNewPrinter(true);
                  }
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

          {/* BLOQUE 2: SELECCIÓN JERÁRQUICA CON OVERLAY DE CARGA */}
          <div className="relative rounded-md">
            {loadingProfiles && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center rounded-md bg-background/80 backdrop-blur-[1px]">
                <div className="h-7 w-7 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" />
                <span className="mt-2 text-xs font-medium text-foreground">
                  Cargando datos de impresoras...
                </span>
              </div>
            )}

            <div className={`grid grid-cols-1 gap-3 transition-opacity ${loadingProfiles ? "opacity-40 pointer-events-none" : ""}`}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">1. Fabricante / Marca</label>
                  <select
                    value={selectedBrand}
                    onChange={(e) => {
                      setSelectedPresetId("");
                      setSelectedBrand(e.target.value);
                    }}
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
                  <label className="block text-xs font-medium mb-1">
                    2. Modelo de Impresora ({printers.length})
                  </label>
                  <select
                    value={printer}
                    onChange={(e) => setPrinter(e.target.value)}
                    className="border rounded p-2 bg-background w-full"
                  >
                    {printers.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium">
                      3. Filamento compatible ({filaments.length})
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setNewFilBase(filament || (filaments[0]?.id ?? ""));
                        setShowFilamentModal((prev) => !prev);
                      }}
                      className="text-xs text-emerald-600 hover:underline font-medium"
                    >
                      + Añadir filamento
                    </button>
                  </div>
                  <select
                    value={filament}
                    onChange={(e) => setFilament(e.target.value)}
                    className="border rounded p-2 bg-background w-full"
                  >
                    {filaments.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.is_custom ? `★ ${item.name}` : item.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">
                    4. Proceso / Calidad ({processes.length})
                  </label>
                  <select
                    value={process}
                    onChange={(e) => setProcess(e.target.value)}
                    className="border rounded p-2 bg-background w-full"
                  >
                    {processes.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.is_custom ? `★ ${item.name}` : item.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* PANEL DESPLEGABLE PARA CREAR NUEVO FILAMENTO */}
          {showFilamentModal && (
            <div className="p-3 rounded-md border border-emerald-500/40 bg-emerald-500/5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-xs">Nuevo Perfil de Filamento</span>
                <button
                  type="button"
                  onClick={() => setShowFilamentModal(false)}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Cerrar
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Nombre (ej. eSUN PLA+ Negro)"
                  value={newFilName}
                  onChange={(e) => setNewFilName(e.target.value)}
                  className="border rounded p-1.5 bg-background text-xs"
                />
                <select
                  value={newFilBase}
                  onChange={(e) => setNewFilBase(e.target.value)}
                  className="border rounded p-1.5 bg-background text-xs"
                >
                  {filaments.map((f) => (
                    <option key={f.id} value={f.id}>
                      Base: {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="block">
                  <span className="text-[11px] text-muted-foreground">Boquilla (°C)</span>
                  <input
                    type="number"
                    value={newFilNozzleTemp}
                    onChange={(e) => setNewFilNozzleTemp(e.target.value)}
                    className="border rounded p-1.5 w-full bg-background text-xs mt-0.5"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-muted-foreground">Cama (°C)</span>
                  <input
                    type="number"
                    value={newFilBedTemp}
                    onChange={(e) => setNewFilBedTemp(e.target.value)}
                    className="border rounded p-1.5 w-full bg-background text-xs mt-0.5"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-muted-foreground">Flujo (Flow)</span>
                  <input
                    type="text"
                    value={newFilFlow}
                    onChange={(e) => setNewFilFlow(e.target.value)}
                    className="border rounded p-1.5 w-full bg-background text-xs mt-0.5"
                  />
                </label>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleCreateFilament}
                  disabled={savingFilament}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded text-xs font-medium"
                >
                  {savingFilament ? "Guardando..." : "Guardar Filamento"}
                </button>
              </div>
            </div>
          )}

          {/* AVISO DE CAMBIOS SIN GUARDAR EN EL PROCESO */}
          {isDirty && (
            <div className="p-3 rounded-md border border-amber-500/50 bg-amber-500/10 space-y-2">
              <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                Has modificado parámetros del perfil. Guárdalo como un nuevo Proceso / Calidad:
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Nombre nuevo proceso (ej. 0.20mm Rápido)"
                  value={newProcessName}
                  onChange={(e) => setNewProcessName(e.target.value)}
                  className="border rounded p-1.5 bg-background text-xs flex-1"
                />
                <button
                  type="button"
                  onClick={handleSaveCustomProcess}
                  disabled={savingProcess}
                  className="bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap"
                >
                  {savingProcess ? "Guardando..." : "Guardar proceso"}
                </button>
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
                      value={overrides.hot_plate_temp}
                      onChange={(e) => handleOverrideChange("hot_plate_temp", e.target.value)}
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

          {successMsg && (
            <div className="p-3 rounded bg-emerald-500/10 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs">
              {successMsg}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded bg-red-500/10 border border-red-500/40 text-red-600 dark:text-red-400 text-xs">
              <strong>Error:</strong> {errorMsg}
            </div>
          )}

          {/* BARRA INFERIOR DE ACCIONES ESTILO ORCASLICER */}
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t">
            <button
              type="button"
              onClick={handleSlice}
              disabled={slicing || !printer}
              className="bg-slate-700 hover:bg-slate-800 disabled:opacity-50 text-white px-4 py-2 rounded font-medium text-xs"
            >
              {slicing
                ? "Laminando en servidor..."
                : resultGcode
                ? "Volver a laminar"
                : "Generar G-code"}
            </button>

            {resultGcode && (
              <div className="relative inline-flex rounded shadow-sm">
                <button
                  type="button"
                  disabled={attaching}
                  onClick={() =>
                    postSliceAction === "download"
                      ? handleDownloadGcode()
                      : handleAttachToModel()
                  }
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 rounded-l font-medium text-xs flex items-center gap-1.5"
                >
                  {attaching
                    ? "Adjuntando..."
                    : postSliceAction === "download"
                    ? "Descargar G-code"
                    : "Adjuntar a ficha del modelo"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowActionMenu((prev) => !prev)}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-2 rounded-r border-l border-emerald-500 text-xs"
                  title="Cambiar acción"
                >
                  ▼
                </button>

                {showActionMenu && (
                  <div className="absolute right-0 bottom-full mb-1 w-60 rounded-md shadow-lg bg-background border z-30 py-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setPostSliceAction("download");
                        setShowActionMenu(false);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-muted flex items-center justify-between"
                    >
                      <span>Descargar archivo .gcode</span>
                      {postSliceAction === "download" && (
                        <span className="text-emerald-600 font-bold">✓</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPostSliceAction("attach");
                        setShowActionMenu(false);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-muted flex items-center justify-between"
                    >
                      <span>Adjuntar a ficha en PrintStash</span>
                      {postSliceAction === "attach" && (
                        <span className="text-emerald-600 font-bold">✓</span>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* COLUMNA DERECHA: VISOR 3D DEL G-CODE GENERADO */}
        {resultGcode && gcodeUrl && (
          <div className="lg:col-span-6 min-h-[540px]">
            <GcodeViewer gcodeUrl={gcodeUrl} />
          </div>
        )}
      </div>
    </div>
  );
};
