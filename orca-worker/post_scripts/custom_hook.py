#!/usr/bin/env python3
import sys

gcode_path = sys.argv[1]

with open(gcode_path, "r", encoding="utf-8") as f:
    lines = f.readlines()

# Ejemplo: Añadir comentario de auditoría o inyectar comando Klipper al inicio
header = [
    "; Procesado automáticamente por PrintStash + OrcaSlicer Worker\n",
    "; SET_PRINT_STATS_INFO TOTAL_LAYER=...\n"
]

with open(gcode_path, "w", encoding="utf-8") as f:
    f.writelines(header + lines)
