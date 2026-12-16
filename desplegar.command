#!/bin/bash
# Doble clic: sube Puente a AWS (Lambda + API Gateway + DynamoDB + CloudFront).
#
# Hace tres cosas, en orden:
#   1. compila la app de Expo para web, con el dominio de producción adentro
#   2. despliega el stack de CDK (infra/)
#   3. te dice en qué URL quedó
#
# La primera vez el dominio todavía no existe: se sirve en https://<algo>.cloudfront.net hasta que
# los registros DNS estén en Cloudflare y el certificado diga ISSUED. Entonces vuelve a correr esto
# con CERT_ARN puesto (lo imprime `./desplegar.command` al final) y ya responde en el dominio.
set -e
cd "$(dirname "$0")" || exit 1

DOMAIN="${PUENTE_DOMAIN:-puente.cmm.fyi}"
# MODE=test -> banco simulado, sin dinero real. Cualquier otra cosa -> pey en vivo.
MODE="${MODE:-live}"
export AWS_REGION="${AWS_REGION:-us-east-2}"

if ! aws sts get-caller-identity >/dev/null 2>&1; then
  echo "No hay sesión de AWS. Corre primero aws-login.command"
  exit 1
fi

echo ""
echo "  Puente -> AWS  ·  dominio ${DOMAIN}  ·  región ${AWS_REGION}  ·  modo ${MODE}"
echo ""

echo "[1/2] Compilando la app para web..."
( cd app && PUENTE_API_URL="https://${DOMAIN}" EXPO_PUBLIC_ALLOWED_API_ORIGINS="https://${DOMAIN}" npm run build:web )

echo "[2/2] Desplegando la infraestructura..."
cd infra
[ -d node_modules ] || npm install
if [ -n "$CERT_ARN" ]; then
  npx cdk deploy --require-approval never -c "domain=${DOMAIN}" -c "mode=${MODE}" -c "certArn=${CERT_ARN}"
else
  npx cdk deploy --require-approval never -c "domain=${DOMAIN}" -c "mode=${MODE}"
fi

echo ""
echo "  Listo. Revisa la salud en https://${DOMAIN}/health"
echo "  (si el dominio aún no apunta a AWS, usa el CloudFrontDomain de arriba)"
echo ""
