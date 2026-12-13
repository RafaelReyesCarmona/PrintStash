FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

# Dependencias de sistema para OrcaSlicer Ubuntu 24.04 en modo headless (sin FUSE)
RUN apt-get update && apt-get install -y \
    python3 python3-pip git curl wget jq ca-certificates \
    xvfb libgtk-3-0 libgl1 libglx-mesa0 libglu1-mesa libwebkit2gtk-4.1-0 \
    libosmesa6 libnss3 libxss1 libasound2t64 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/orca

# 1. Clonar la base de datos de perfiles de SimplyPrint
RUN git clone --depth 1 https://github.com/SimplyPrint/slicer-profiles-db /opt/profiles-db

# 2. Descargar y extraer automáticamente la última AppImage de Ubuntu 24.04 x64
RUN LATEST_URL="https://github.com/RafaelReyesCarmona/OrcaSlicer_Post-processing_view/releases/download/V2.6.0-dev_PostScript_View/OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.6.0-dev.AppImage" && \
    echo "Descargando: $LATEST_URL" && \
    wget -q "$LATEST_URL" -O OrcaSlicer.AppImage && \
    chmod +x OrcaSlicer.AppImage && \
    ./OrcaSlicer.AppImage --appimage-extract && \
    mv squashfs-root /opt/orcaslicer-bin && \
    rm OrcaSlicer.AppImage

# 3. Instalar FastAPI y Uvicorn para el microservicio
RUN pip3 install --break-system-packages fastapi uvicorn pydantic

COPY main.py /opt/orca/main.py
COPY post_scripts/ /opt/orca/post_scripts/
RUN chmod +x /opt/orca/post_scripts/*.py || true

EXPOSE 8001
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]
