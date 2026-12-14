import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

interface GcodeViewerProps {
  gcodeUrl: string;
}

interface MoveSegment {
  x1: number;
  y1: number;
  z1: number;
  x2: number;
  y2: number;
  z2: number;
  type: string;
  isTravel: boolean;
}

const FEATURE_COLORS: Record<string, number> = {
  "Outer wall": 0xff6b35,
  "Inner wall": 0xf7c548,
  "Sparse infill": 0x3b82f6,
  "Internal solid infill": 0x60a5fa,
  "Top surface": 0x10b981,
  "Bottom surface": 0x059669,
  "Support": 0xa855f7,
  "Support interface": 0xd946ef,
  "Skirt": 0x94a3b8,
  "Brim": 0x94a3b8,
  "Travel": 0x475569,
  "Default": 0x22c55e,
};

export const GcodeViewer: React.FC<GcodeViewerProps> = ({ gcodeUrl }) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [layers, setLayers] = useState<MoveSegment[][]>([]);
  const [maxLayer, setMaxLayer] = useState(0);
  const [currentLayer, setCurrentLayer] = useState(0);
  const [showTravels, setShowTravels] = useState(false);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<{ time?: string; filament?: string }>({});

  const sceneRef = useRef<THREE.Scene | null>(null);
  const linesGroupRef = useRef<THREE.Group | null>(null);

  // 1. Descargar y parsear el G-code en capas
  useEffect(() => {
    let cancelled = false;
    async function loadAndParse() {
      setLoading(true);
      try {
        const res = await fetch(gcodeUrl);
        const text = await res.text();
        if (cancelled) return;

        const rawLines = text.split(/\r?\n/);
        const parsedLayers: MoveSegment[][] = [[]];
        let curX = 0, curY = 0, curZ = 0, curE = 0;
        let isRelativeE = false;
        let currentType = "Default";
        let estTime = "";
        let estFilament = "";

        for (const line of rawLines) {
          const trimmed = line.trim();
          if (trimmed.startsWith(";")) {
            if (trimmed.startsWith(";TYPE:")) {
              currentType = trimmed.replace(";TYPE:", "").trim();
            } else if (trimmed.startsWith(";LAYER_CHANGE") || trimmed.startsWith("; layer ")) {
              if (parsedLayers[parsedLayers.length - 1].length > 0) {
                parsedLayers.push([]);
              }
            } else if (trimmed.includes("estimated printing time")) {
              estTime = trimmed.split("=")[1]?.trim() || estTime;
            } else if (trimmed.includes("total filament used [g]")) {
              estFilament = `${trimmed.split("=")[1]?.trim()} g`;
            }
            continue;
          }

          const code = trimmed.split(";")[0].trim();
          if (!code) continue;

          if (code.startsWith("M83")) {
            isRelativeE = true;
            continue;
          }
          if (code.startsWith("M82")) {
            isRelativeE = false;
            continue;
          }
          if (code.startsWith("G92")) {
            const eMatch = code.match(/E([-0-9.]+)/);
            if (eMatch) curE = parseFloat(eMatch[1]);
            continue;
          }

          if (code.startsWith("G0 ") || code.startsWith("G1 ")) {
            const xMatch = code.match(/X([-0-9.]+)/);
            const yMatch = code.match(/Y([-0-9.]+)/);
            const zMatch = code.match(/Z([-0-9.]+)/);
            const eMatch = code.match(/E([-0-9.]+)/);

            const nextX = xMatch ? parseFloat(xMatch[1]) : curX;
            const nextY = yMatch ? parseFloat(yMatch[1]) : curY;
            const nextZ = zMatch ? parseFloat(zMatch[1]) : curZ;
            const nextE = eMatch ? parseFloat(eMatch[1]) : (isRelativeE ? 0 : curE);

            const deltaE = isRelativeE ? nextE : nextE - curE;
            const isExtruding = deltaE > 0.00001;

            // Si sube Z sin extruir o cambia de capa por altura
            if (nextZ > curZ + 0.01 && parsedLayers[parsedLayers.length - 1].length > 0) {
              parsedLayers.push([]);
            }

            if (nextX !== curX || nextY !== curY || nextZ !== curZ) {
              parsedLayers[parsedLayers.length - 1].push({
                x1: curX,
                y1: curZ, // Three.js usa Y vertical
                z1: -curY,
                x2: nextX,
                y2: nextZ,
                z2: -nextY,
                type: isExtruding ? currentType : "Travel",
                isTravel: !isExtruding,
              });
            }

            curX = nextX;
            curY = nextY;
            curZ = nextZ;
            if (!isRelativeE && eMatch) curE = nextE;
          }
        }

        const nonEmpty = parsedLayers.filter((l) => l.length > 0);
        setLayers(nonEmpty);
        setMaxLayer(Math.max(0, nonEmpty.length - 1));
        setCurrentLayer(Math.max(0, nonEmpty.length - 1));
        setStats({ time: estTime, filament: estFilament });
      } catch (e) {
        console.error("Error cargando G-code en el visor", e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadAndParse();
    return () => {
      cancelled = true;
    };
  }, [gcodeUrl]);

  // 2. Inicializar escena WebGL (Three.js + OrbitControls)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0f172a);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 2000);
    camera.position.set(140, 140, 180);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(100, 10, -100);

    // Rejilla de cama de impresión (220x220 mm)
    const gridHelper = new THREE.GridHelper(220, 22, 0x334155, 0x1e293b);
    gridHelper.position.set(110, 0, -110);
    scene.add(gridHelper);

    const group = new THREE.Group();
    scene.add(group);
    linesGroupRef.current = group;

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", handleResize);
      renderer.dispose();
    };
  }, []);

  // 3. Reconstruir geometría hasta la capa seleccionada
  useEffect(() => {
    const group = linesGroupRef.current;
    if (!group || layers.length === 0) return;

    while (group.children.length > 0) {
      const child = group.children[0] as THREE.LineSegments;
      child.geometry.dispose();
      group.remove(child);
    }

    const buckets: Record<string, number[]> = {};
    for (let l = 0; l <= currentLayer && l < layers.length; l++) {
      for (const seg of layers[l]) {
        if (seg.isTravel && !showTravels) continue;
        const key = seg.isTravel ? "Travel" : (FEATURE_COLORS[seg.type] ? seg.type : "Default");
        if (!buckets[key]) buckets[key] = [];
        buckets[key].push(seg.x1, seg.y1, seg.z1, seg.x2, seg.y2, seg.z2);
      }
    }

    for (const [type, positions] of Object.entries(buckets)) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      const material = new THREE.LineBasicMaterial({
        color: FEATURE_COLORS[type] ?? FEATURE_COLORS.Default,
        transparent: type === "Travel",
        opacity: type === "Travel" ? 0.25 : 0.95,
      });
      group.add(new THREE.LineSegments(geometry, material));
    }

    // Centrar la cámara en el centro real del modelo
    const box = new THREE.Box3().setFromObject(group);
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3());
      const grid = sceneRef.current?.children.find((c) => c instanceof THREE.GridHelper);
      if (grid) grid.position.set(center.x, 0, center.z);
    }
  }, [layers, currentLayer, showTravels]);

  return (
    <div className="flex flex-col h-full border rounded-md overflow-hidden bg-slate-950 text-slate-100">
      <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs">
        <span className="font-semibold text-emerald-400">Vista Previa G-code</span>
        <div className="flex gap-3 text-slate-300">
          {stats.time && <span>⏱ {stats.time}</span>}
          {stats.filament && <span>🧵 {stats.filament}</span>}
        </div>
      </div>

      <div className="relative flex-1 min-h-[380px]">
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/80 text-xs">
            Renderizando capas...
          </div>
        )}
        <div ref={mountRef} className="w-full h-full" />
      </div>

      {/* Control inferior de capas */}
      <div className="p-3 bg-slate-900 border-t border-slate-800 space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span>
            Capa: <strong>{currentLayer + 1}</strong> / {maxLayer + 1}
          </span>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showTravels}
              onChange={(e) => setShowTravels(e.target.checked)}
              className="rounded"
            />
            Mostrar desplazamientos (Travel)
          </label>
        </div>

        <input
          type="range"
          min={0}
          max={maxLayer}
          value={currentLayer}
          onChange={(e) => setCurrentLayer(Number(e.target.value))}
          className="w-full accent-emerald-500 cursor-pointer"
        />

        {/* Leyenda de colores por tipo de extrusión */}
        <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-300">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: "#ff6b35" }} />
            Pared ext.
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: "#f7c548" }} />
            Pared int.
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: "#3b82f6" }} />
            Relleno
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: "#10b981" }} />
            Sup. superior
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: "#a855f7" }} />
            Soportes
          </span>
        </div>
      </div>
    </div>
  );
};
