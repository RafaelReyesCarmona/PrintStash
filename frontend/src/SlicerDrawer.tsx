import React, { useState } from 'react';

interface SlicerDrawerProps {
  modelId: string;
  modelFilePath: string;
}

export const SlicerDrawer: React.FC<SlicerDrawerProps> = ({ modelId, modelFilePath }) => {
  const [printer, setPrinter] = useState('Bambu Lab P1S 0.4 nozzle.json');
  const [filament, setFilament] = useState('Generic PLA.json');
  const [process, setProcess] = useState('0.20mm Standard @BBL X1C.json');

  // Estado para ajuste fino (claves exactas de OrcaSlicer)
  const [overrides, setOverrides] = useState<Record<string, string>>({
    layer_height: '0.20',
    wall_loops: '3',
    sparse_infill_density: '15%',
    sparse_infill_pattern: 'gyroid',
    enable_support: '0',
    brim_type: 'no_brim',
  });
  const [loading, setLoading] = useState(false);

  const handleOverrideChange = (key: string, value: string) => {
    setOverrides((prev) => ({ ...prev, [key]: value }));
  };

  const handleSlice = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/slicer/models/${modelId}/slice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model_file_path: modelFilePath,
          printer_profile: printer,
          filament_profile: filament,
          process_profile: process,
          overrides,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      alert('G-code generado y guardado en revisiones');
    } catch (err) {
      console.error(err);
      alert('Error al laminar el modelo');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-4 border rounded space-y-4">
      <h3 className="font-bold text-lg">Laminar con OrcaSlicer</h3>

      {/* Selectores base */}
      <div className="grid grid-cols-1 gap-2">
        <label>Impresora: <input value={printer} onChange={e => setPrinter(e.target.value)} className="border p-1 w-full" /></label>
        <label>Filamento: <input value={filament} onChange={e => setFilament(e.target.value)} className="border p-1 w-full" /></label>
        <label>Proceso base: <input value={process} onChange={e => setProcess(e.target.value)} className="border p-1 w-full" /></label>
      </div>

      {/* Ajuste fino de parámetros */}
      <div className="grid grid-cols-2 gap-3 pt-2 border-t">
        <label>Altura de capa (mm)
          <input value={overrides.layer_height} onChange={e => handleOverrideChange('layer_height', e.target.value)} className="border p-1 w-full" />
        </label>
        <label>Perímetros (paredes)
          <input type="number" value={overrides.wall_loops} onChange={e => handleOverrideChange('wall_loops', e.target.value)} className="border p-1 w-full" />
        </label>
        <label>Relleno (%)
          <input value={overrides.sparse_infill_density} onChange={e => handleOverrideChange('sparse_infill_density', e.target.value)} className="border p-1 w-full" />
        </label>
        <label>Patrón relleno
          <select value={overrides.sparse_infill_pattern} onChange={e => handleOverrideChange('sparse_infill_pattern', e.target.value)} className="border p-1 w-full">
            <option value="gyroid">Gyroid</option>
            <option value="grid">Grid</option>
            <option value="cubic">Cubic</option>
            <option value=" rectilinear">Rectilinear</option>
          </select>
        </label>
        <label>Soportes (0 = No, 1 = Sí)
          <select value={overrides.enable_support} onChange={e => handleOverrideChange('enable_support', e.target.value)} className="border p-1 w-full">
            <option value="0">Desactivados</option>
            <option value="1">Activados</option>
          </select>
        </label>
      </div>

      <button onClick={handleSlice} disabled={loading} className="bg-blue-600 text-white px-4 py-2 rounded">
        {loading ? 'Laminando...' : 'Generar G-code'}
      </button>
    </div>
  );
};
