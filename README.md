# Puente — CoDi aunque el cliente no tenga datos

Pagos CoDi para comercios mexicanos, sobre la API de [pey](https://docs.pey.mx). El comercio cobra con **un solo QR** que sirve en dos casos:

- **Los dos tienen internet.** El cliente escanea el QR con la cámara, sin instalar nada, y aprueba el cobro CoDi en la app de su banco. El dinero cae directo en la CLABE del comercio. El comercio también puede mostrar el QR CoDi oficial de pey.
- **El cliente no tiene datos y el comercio sí.** El celular del cliente verifica el QR sin red, firma el pago con su llave P-256 y muestra un QR. El comercio lo escanea y el backend valida y descuenta del saldo que el cliente recargó antes con ese comercio. El cliente se lleva un recibo firmado que también lee sin red.

Decisiones clave:

- **Comercios sin API key.** Se registran con nombre, celular, PIN y su CLABE; Puente da de alta la CLABE en pey y solo deja cobrar cuando pey la activa.
- **Saldo de circuito cerrado.** La recarga se paga con CoDi directo a la CLABE del comercio donde se va a gastar. Puente no guarda dinero, solo lleva la cuenta.
- **El comercio aprueba cada recarga.** El cliente la pide, el comercio la acepta o rechaza en su app, y solo entonces le llega el cobro CoDi al cliente.
- **Historial** para comercio y cliente (el del cliente se ve también sin conexión).
- Interfaz en español, diseño plano, animaciones con resortes estilo Apple, sonidos y vibración en los momentos que importan.

## Arranque rápido

```bash
docker compose up
```

Sin `.env` arranca en **modo sandbox**: pey simulado con un banco de prueba y dos comercios demo (celular `5500000001` / `5500000002`, PIN `1234`).

| Servicio | URL |
|---|---|
| API | http://localhost:8000 · salud en `/health` |
| Página de pago | `http://localhost:8000/p/<chargeId>` |
| Banco de prueba (solo sandbox) | `http://localhost:8000/sandbox/codi/<ref>` |
| DynamoDB Local | `localhost:8001` · tableros `puente` y `puente_test` |

### Producción con pey

En local, crea un `.env` en la raíz (está en `.gitignore`; ver `.env.example`):

```
PEY_MODE=live
PEY_API_KEY=sk_live_...
SEED_DEMO_DATA=false
# Opcional: webhook registrado en portal.pey.mx → Desarrollador
PEY_WEBHOOK_SECRET=whsec_...
```

En AWS las llaves no van en `.env` ni en variables de entorno: se guardan cifradas en Parameter Store con `pey-key.command` (ver [Despliegue](#despliegue-en-aws)).

pey no tiene ambiente de pruebas: se prueba con montos chicos. Sin webhook, el backend consulta a pey cada minuto para confirmar pagos. Con webhook (Standard Webhooks), la confirmación es inmediata.

### App (Expo)

```bash
cd app
npm install
npx expo start          # o --web para el navegador
```

En web, `?api=<origen del backend>` en la URL elige el servidor. En el celular, toca **Cambiar servidor** en la pantalla de inicio y pon la IP de tu laptop en la red Wi-Fi (`make lan`) o un túnel HTTPS. La biometría y la llave segura necesitan un development build (`npx expo run:android` o `eas build --profile development`).

En macOS hay atajos de doble clic: `start.command` (backend con Docker), `actualizar.command` (reinicia sin reconstruir), `app.command` (Expo web en :8082) y `ngrok.command` (túnel público).

### Pruébalo (sandbox)

1. **Comercio.** Entra a **Soy comercio → Ya tengo cuenta** con `5500000001` / `1234`, teclea $45 y toca **Cobrar**.
2. **Con datos.** Con otro celular escanea el QR con la cámara. En la página de pago pon un celular y aprueba en el banco de prueba. El comercio ve *Pagado · Con CoDi*.
3. **Recarga.** En **Soy cliente** crea tu monedero con tu celular y pide una recarga de $100. El comercio la acepta en su pantalla; apruébala en el banco de prueba.
4. **Sin datos.** Pon el celular del cliente en modo avión. El comercio genera un cobro nuevo; el cliente toca **Pagar**, escanea, confirma y muestra su QR. El comercio toca **Escanear pago sin datos**. El cliente escanea el recibo para ver su saldo nuevo.

## Arquitectura

```
                   ┌──────────── QR único: https://api/p/<id>#<solicitud firmada> ───────────┐
                   │                                                                          │
celular con datos ─┴─► /p/<id> ──► pey: cobro CoDi (push o QR) ──► app del banco ──► CLABE del comercio
                                                                                         │
                          webhook Standard Webhooks / consulta cada 5 s ◄────────────────┘
                                                   │
app comercio ◄── estado (polling / SSE) ── api (Fastify, :8000) ──► db (Postgres 16)
     ▲                                             ▲
     │ escanea el QR de pago                       │ POST /redeem (el comercio tiene internet)
     └───────── celular SIN datos: verifica la solicitud offline, firma el pago (ES256)
```

| Servicio | Rol |
|---|---|
| `db` | DynamoDB Local, el mismo tablero que en AWS. |
| `table` | Una sola ejecución: crea los tableros (`puente` y `puente_test`) y luego el seed (solo sandbox). |
| `api` | Node 22 + Fastify 5 + DynamoDB, con recarga en caliente (`tsx watch`). |

### Backend (`backend/`)

- `src/ddb.ts`: **un solo tablero** de DynamoDB, con la tabla de claves de cada entidad y los dos índices (`GSI1`, `GSI2`). Montos siempre en centavos. Las invariantes del dinero, que antes vivían en el esquema de Postgres, ahora son condiciones de escritura: unicidad con items «puntero» y `attribute_not_exists` (celular, slug, llave pública, `provider_ref`, `transaction_id` de pey), saldo con `ConditionExpression balance_cents >= :monto`, y todo lo que debe pasar junto en un `TransactWriteItems`.
- `src/crypto/`: JWS compacto ES256 (firmas `r||s`), el mismo formato que firma la app con `@noble/curves`. La llave del emisor firma solicitudes y recibos.
- `src/pey/`: `LivePey` (API real: `/bank-account`, `/codi/qr`, `/codi/pn`, `/transaction/*`, webhooks) y `SandboxPey` (sin red).
- `src/services/`: comercios (alta, PIN con scrypt, sesiones), cobros, liquidación idempotente, recargas, historial y el consultor de pagos.
- `src/lambda.ts`: la misma app de Fastify dentro de una Lambda (API Gateway, formato 2.0) y el reloj del poller que invoca EventBridge.
- Los errores devuelven códigos estables (`{"error": {"code": "errors.insufficient_balance"}}`) que la app traduce.

| Método | Ruta | Quién | Para qué |
|---|---|---|---|
| `POST` | `/v1/merchants/signup` · `/v1/merchants/login` | comercio | Alta con CLABE / entrar con celular y PIN |
| `GET` | `/v1/merchant/me` · `/v1/merchant/activity` | comercio | Cuenta y estado de la CLABE · historial y totales de hoy |
| `POST` | `/v1/merchant/charges` | comercio | Crea el cobro y devuelve el QR único |
| `GET` | `/v1/merchant/charges/:id` | comercio | Estado del cobro (la app consulta cada 2 s) |
| `POST` | `/v1/merchant/charges/:id/codi-qr` | comercio | QR CoDi oficial de pey |
| `POST` | `/v1/merchant/charges/:id/redeem` | comercio | Sin datos: valida el pago firmado y descuenta |
| `GET` | `/v1/merchant/topups` · `POST …/:id/accept` · `…/:id/reject` | comercio | Solicitudes de recarga |
| `GET` | `/p/:id` · `POST /p/:id/push` · `GET /p/:id/status` | público | Página de pago con datos |
| `POST` | `/v1/wallets` | app | Registra el monedero (llave pública + celular) |
| `GET` | `/v1/wallets/me/balances` · `/v1/wallets/me/activity` | app (`X-Wallet-Auth`) | Saldos por comercio · historial |
| `POST` | `/v1/wallets/me/topups` · `GET …/:id` · `POST …/:id/cancel` | app | Pedir y seguir una recarga |
| `POST` | `/v1/wallets/me/charges/:id/push` | app | Pagar un cobro desde la app del banco |
| `GET` | `/v1/merchants` | app | Comercios con CLABE activa |
| `POST` | `/v1/webhooks/pey` | pey | Confirma pagos (Standard Webhooks) |
| `GET` | `/v1/issuer/jwks` | app | Llave pública del emisor |

### App (`app/`)

- `src/app/`: pantallas con Expo Router. `cliente/` (saldo, pagar, recargar, historial) y `comercio/` (registro, entrar, teclado con solicitudes de recarga, cobro con QR, historial).
- `src/lib/jws.ts`: firma y verificación sin red, en TypeScript puro (`node --test`).
- `src/lib/wallet.ts`: llave en SecureStore, biometría antes de cada pago, contador persistido y caché de saldo e historial.
- `src/components/motion.tsx`: resortes (response/damping de Apple), control segmentado, palomita de éxito; respeta "reducir movimiento".
- `src/lib/feedback*.ts` + `sound-spec.ts`: sonidos sintetizados (Web Audio en web, WAV generados en `assets/sounds` para iOS/Android) y vibración.
- `src/components/scanner*.tsx`: cámara trasera hasta 1080p con enfoque continuo, toque para enfocar, zoom y linterna.

## Seguridad

- **Sesión del comercio.** En la app nativa va en `Authorization: Bearer` y el token vive en Keychain / Keystore. En web es una cookie `HttpOnly` + `SameSite=Lax` (en producción `__Host-` y `Secure`): JavaScript nunca ve el token. Las peticiones que modifican algo con cookie deben llevar `X-Puente-Csrf: 1`. La sesión caduca tras `SESSION_TTL_DAYS` sin uso.
- **Límites por IP** en login, registro, alta de monedero y push CoDi (`RATE_LIMIT`). Los contadores viven en DynamoDB, no en memoria: con Lambda cada intento puede caer en otro proceso. Igual el freno de PIN (5 fallos por celular cada 15 min). Detrás de un proxy (ngrok, ALB) pon `TRUST_PROXY=true`; con la API expuesta directo, `false`. En AWS la IP real llega en `x-puente-ip`, que una función de CloudFront reescribe en cada petición (`CLIENT_IP_HEADER`): de `X-Forwarded-For` el primer valor lo pone quien llama, así que no sirve para esto.
- **Producción** (`ENVIRONMENT=production`) se niega a arrancar con `CORS_ORIGINS=*`, sin HTTPS, con datos demo o con los límites apagados. Web y API deben compartir sitio (mismo dominio o subdominios) para que la cookie viaje.
- **Servidor de la app.** El servidor por defecto se fija al compilar (`PUENTE_API_URL`). En desarrollo la web acepta `?api=` y el botón «Cambiar servidor» con cualquier origen http(s). En producción (`__DEV__` falso) la app **ignora `?api=` y cualquier valor guardado** que no esté en `EXPO_PUBLIC_ALLOWED_API_ORIGINS` (orígenes https separados por comas, también al compilar) y oculta el botón. Sin esto, un enlace manipulado podría mandar el celular y el PIN a otro servidor.
- La llave privada del monedero del cliente **no debe vivir en un navegador**: el monedero es de la app nativa.

## Pruebas

```bash
docker compose up -d db                          # DynamoDB Local en :8001
cd backend && npm test                           # tsc + vitest
cd app && npm run typecheck && npm test
```

47 pruebas en total (29 de flujo de punta a punta): registro de comercios, QR único, pago con datos, webhook y duplicados, recargas que esperan al comercio, rechazo y cancelación, pago sin datos, doble cobro, contador reusado, saldo insuficiente, comercio ajeno, historial de ambos lados, los límites compartidos en DynamoDB y el cliente de pey en vivo (con `fetch` simulado). Corren contra DynamoDB Local sobre el tablero `puente_test`, con el mismo esquema que AWS.

## Despliegue en AWS

Todo es por uso: sin tráfico no se paga capacidad reservada. Al volumen de unos cuantos comercios la cuenta queda en **uno o dos dólares al mes**, casi todo de CloudWatch Logs.

```
Cloudflare (DNS) ──► CloudFront ──┬── /            S3 privado (la app de Expo, export web)
                                  └── /v1 /p ...   API Gateway (HTTP API) ──► Lambda ──► DynamoDB
                                                                                 ▲
                                         EventBridge, cada minuto ────────────────┘  (confirma con pey)
```

Un solo dominio para la web y la API: así la cookie de sesión es del mismo sitio (y el prefijo `__Host-` funciona), no hace falta CORS y Cloudflare solo necesita un CNAME. El stack vive en `us-east-2` (la tarifa más baja; `mx-central-1` acerca el origen a cambio de ~15% más caro) y el certificado en `us-east-1`, que es de donde CloudFront los toma.

| Pieza | Qué es |
|---|---|
| `infra/lib/puente-stack.ts` | El stack completo de CDK. Si cambian las claves o los índices del tablero, cámbialos también en `backend/scripts/table.ts`: son el mismo esquema. |
| `desplegar.command` | Doble clic: compila la app para web y despliega. |
| `pey-key.command` | Doble clic: guarda la llave de pey cifrada en Parameter Store. |

### La primera vez

```bash
./aws-login.command                     # sesión de AWS
cd infra && npx cdk bootstrap           # una sola vez por cuenta y región
cd .. && ./desplegar.command            # queda sirviendo en https://<algo>.cloudfront.net
./pey-key.command                       # la llave de pey (y el secreto del webhook)
```

Luego, en Cloudflare (los dos registros **DNS only**, sin la nube naranja: con proxy, CloudFront no ve al visitante y los límites por IP dejarían de distinguir a nadie):

| Tipo | Nombre | Contenido |
|---|---|---|
| CNAME | `_<validación>.puente` | `_<...>.acm-validations.aws` · lo da ACM, valida el certificado |
| CNAME | `puente` | `<algo>.cloudfront.net` · el dominio de la distribución |

Cuando el certificado diga `ISSUED` (minutos después del primer registro), vuelve a desplegar para que CloudFront atienda el dominio:

```bash
CERT_ARN=arn:aws:acm:us-east-1:...:certificate/... ./desplegar.command
```

El webhook de pey apunta a `https://<dominio>/v1/webhooks/pey` (portal.pey.mx → Desarrollador). Sin webhook, la confirmación llega por el reloj de EventBridge, que pregunta cada minuto.

### Modo de prueba

Para enseñar la app o recorrer los dos flujos sin mover dinero, sin aflojar nada más (las cookies `__Host-`, HSTS, el CORS y los límites por IP siguen igual que en producción):

```bash
MODE=test ./desplegar.command                                   # el banco simulado en vez de pey
cd backend && TABLE_NAME=<tabla> AWS_REGION=us-east-2 \
  SEED_DEMO_DATA=true PEY_MODE=sandbox npx tsx scripts/seed.ts --remote   # comercios demo
```

Queda `/sandbox/codi/<ref>` haciendo de app del banco, y los dos comercios demo (celular `5500000001` / `5500000002`, PIN `1234`). `/health` lo dice con `"test_mode": true` y `"pey_mode": "sandbox"`.

Para volver a producción, `./desplegar.command` a secas. Dos cosas pasan solas al arrancar en vivo:

- **Los comercios demo dejan de poder cobrar.** Cualquier comercio con cuenta `sbx_...` pasa a `bank_status = NONE` (si no, cobrarían contra una CLABE que no existe). Borrarlos del todo es a mano.
- **A una CLABE de verdad nunca la activa el banco simulado.** En modo de prueba, un comercio dado de alta en vivo y todavía pendiente en pey no se marca ACTIVE: se le pregunta a pey, no al simulador.

### Qué mirar

```bash
curl https://<dominio>/health            # db, pey, webhook y la llave del emisor
aws logs tail /aws/lambda/<fn> --follow --region us-east-2
```

El tablero tiene **point-in-time recovery** y `RemovalPolicy.RETAIN`: `cdk destroy` se lleva todo menos los saldos.

## Limitaciones conocidas

- **Llave del cliente:** vive en SecureStore y la biometría protege el pago, no la llave. Para producción va en Secure Enclave / StrongBox con Key Attestation.
- **Devoluciones:** los cobros pagados dos veces quedan en `needs_refund` y se devuelven a mano.
- **Llave del emisor:** se genera en el primer arranque y se guarda en el tablero (cifrado en reposo). Producción seria: firmar con KMS, para que la llave privada no salga nunca del HSM.
- **Estado del cobro:** la pantalla del comercio consulta cada 2 s. No hay SSE: API Gateway no deja mantener la conexión abierta.
- **Fuera de alcance:** el caso en que ninguno de los dos tiene internet.
- **Regulación:** el saldo es de circuito cerrado y el dinero va directo al comercio. Un saldo usable en varios comercios requeriría licencia IFPE o un banco socio.
