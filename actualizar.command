#!/bin/bash
# Doble clic: reinicia Puente con las imágenes que ya existen (sin descargar nada).
# Úsalo después de cambiar .env o el código; si cambian dependencias usa start.command.
cd "$(dirname "$0")" || exit 1
LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo localhost)"
export PUBLIC_API_URL="http://${LAN_IP}:8000"
docker compose up --no-build --force-recreate
