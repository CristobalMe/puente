#!/bin/bash
# Doble clic: guarda la llave de pey (y el secreto del webhook) para el Puente que ya está en AWS.
#
# Se guardan cifrados en AWS Systems Manager Parameter Store, no en el repo ni en variables de
# entorno. La API los lee al arrancar, así que el cambio se nota en cuanto se renueva la función
# (un minuto, por el reloj del poller) o al instante si vuelves a desplegar.
set -e
cd "$(dirname "$0")" || exit 1
export AWS_REGION="${AWS_REGION:-us-east-2}"

if ! aws sts get-caller-identity >/dev/null 2>&1; then
  echo "No hay sesión de AWS. Corre primero aws-login.command"
  exit 1
fi

echo ""
echo "  Llaves de pey (portal.pey.mx -> Desarrollador). Enter deja la que ya estaba."
echo ""
read -r -s -p "  API key (sk_live_...): " KEY; echo
read -r -s -p "  Secreto del webhook (whsec_..., opcional): " HOOK; echo

if [ -n "$KEY" ]; then
  aws ssm put-parameter --name /puente/pey/api-key --type SecureString --value "$KEY" --overwrite >/dev/null
  echo "  API key guardada."
fi
if [ -n "$HOOK" ]; then
  aws ssm put-parameter --name /puente/pey/webhook-secret --type SecureString --value "$HOOK" --overwrite >/dev/null
  echo "  Secreto del webhook guardado."
fi

echo ""
echo "  Comprobando..."
sleep 2
curl -s "https://${PUENTE_DOMAIN:-puente.cmm.fyi}/health" || true
echo ""
echo "  'pey':'ok' = la llave sirve.  'unauthorized' = pey la rechazó."
echo ""
