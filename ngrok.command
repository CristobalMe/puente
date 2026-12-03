#!/bin/bash
# Doble clic en Finder: publica la demo completa (app web + API) con UN solo túnel de ngrok.
# Requiere start.command y app.command corriendo, y ngrok con authtoken configurado.
cd "$(dirname "$0")" || exit 1

if ! command -v ngrok >/dev/null 2>&1; then
  echo "No encuentro ngrok. Instálalo con:  brew install ngrok"
  echo "y configura tu token con:           ngrok config add-authtoken <TU_TOKEN>"
  read -r -p "Enter para cerrar"; exit 1
fi

cleanup() { kill "$PROXY_PID" "$NGROK_PID" 2>/dev/null; rm -f .ngrok-link.txt; }
trap cleanup EXIT INT TERM

# Proxy local: /v1, /p, /sandbox, /health -> API :8000; lo demás -> Expo web :8082.
node tools/tunnel-proxy.mjs & PROXY_PID=$!
sleep 1

ngrok http 8090 --log stdout --log-format logfmt > /tmp/puente-ngrok.log 2>&1 & NGROK_PID=$!

URL=""
for _ in $(seq 1 30); do
  sleep 1
  URL="$(curl -s http://127.0.0.1:4040/api/tunnels | python3 -c 'import json,sys
try:
    t=json.load(sys.stdin)["tunnels"]; print(next(x["public_url"] for x in t if x["public_url"].startswith("https")))
except Exception: pass' 2>/dev/null)"
  [ -n "$URL" ] && break
  if ! kill -0 "$NGROK_PID" 2>/dev/null; then
    echo "ngrok se detuvo. Último log:"; tail -5 /tmp/puente-ngrok.log
    read -r -p "Enter para cerrar"; exit 1
  fi
done

if [ -z "$URL" ]; then
  echo "No obtuve la URL pública. Log:"; tail -5 /tmp/puente-ngrok.log
  read -r -p "Enter para cerrar"; exit 1
fi

LINK="${URL}/?api=${URL}"
echo "$LINK" > .ngrok-link.txt
echo ""
echo "  Puente en internet"
echo "  App:  ${LINK}"
echo "  API:  ${URL}/health"
echo ""
echo "  Ctrl+C para cerrar el túnel."
wait "$NGROK_PID"
