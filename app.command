#!/bin/bash
# Doble clic en Finder: arranca la app Expo de Puente apuntando a la API de esta Mac.
# Antes corre start.command (backend con Docker).
cd "$(dirname "$0")/app" || exit 1

LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo localhost)"
export PUENTE_API_URL="http://${LAN_IP}:8000"

if [ ! -d node_modules ]; then
  echo "Instalando dependencias de la app (solo la primera vez)..."
  npm install || exit 1
fi

echo ""
echo "  Puente · app"
echo "  API para el celular: ${PUENTE_API_URL}"
echo "  Escanea el QR de abajo con un development build (o Expo Go en Android)."
echo ""

# 8082: 8081 is often taken by another Metro server, and the Y/n prompt would block a double-click run.
npx expo start --lan --port "${EXPO_PORT:-8082}"
