#!/bin/bash
# Doble clic en Finder: levanta DynamoDB Local + API de Puente con Docker.
# QR y página de pago apuntan a la IP de esta Mac en la red Wi-Fi, para que un celular pueda abrirlos.
cd "$(dirname "$0")" || exit 1

if ! docker info >/dev/null 2>&1; then
  echo "Abriendo Docker Desktop..."
  open -a Docker
  until docker info >/dev/null 2>&1; do sleep 2; done
fi

LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo localhost)"
export PUBLIC_API_URL="http://${LAN_IP}:8000"

echo ""
echo "  Puente"
echo "  API:      http://localhost:8000/health"
echo "  En tu red: ${PUBLIC_API_URL}  (pon esta URL en 'Servidor' dentro de la app)"
echo ""

docker compose up --build
