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
| Postgres 16 | `localhost:5432` · `puente` / `puente` |

### Producción con pey

Crea un `.env` en la raíz (está en `.gitignore`; ver `.env.example`):

```
PEY_MODE=live
PEY_API_KEY=sk_live_...
SEED_DEMO_DATA=false
# Opcional: webhook registrado en portal.pey.mx → Desarrollador
PEY_WEBHOOK_SECRET=whsec_...
```

pey no tiene ambiente de pruebas: se prueba con montos chicos. Sin webhook, el backend consulta a pey cada 5 s para confirmar pagos. Con webhook (Standard Webhooks), la confirmación es inmediata.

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
| `db` | Postgres 16. También crea `puente_test` para las pruebas. |
| `migrate` | Una sola ejecución: migraciones SQL y luego el seed (solo sandbox). |
| `api` | Node 22 + Fastify 5 + `pg`, con recarga en caliente (`tsx watch`). |

### Backend (`backend/`)

- `migrations/`: esquema. Montos en centavos (`bigint`), saldo por `(wallet, merchant)` con `CHECK >= 0`, `UNIQUE (wallet_id, counter)` contra pagos repetidos, `topup_requests` para recargas aprobadas por el comercio.
- `src/crypto/`: JWS compacto ES256 (firmas `r||s`), el mismo formato que firma la app con `@noble/curves`. La llave del emisor firma solicitudes y recibos.
- `src/pey/`: `LivePey` (API real: `/bank-account`, `/codi/qr`, `/codi/pn`, `/transaction/*`, webhooks) y `SandboxPey` (sin red).
- `src/services/`: comercios (alta, PIN con scrypt, sesiones), cobros, liquidación idempotente, recargas, historial y el consultor de pagos.
- Los errores devuelven códigos estables (`{"error": {"code": "errors.insufficient_balance"}}`) que la app traduce.

| Método | Ruta | Quién | Para qué |
|---|---|---|---|
| `POST` | `/v1/merchants/signup` · `/v1/merchants/login` | comercio | Alta con CLABE / entrar con celular y PIN |
| `GET` | `/v1/merchant/me` · `/v1/merchant/activity` | comercio | Cuenta y estado de la CLABE · historial y totales de hoy |
| `POST` | `/v1/merchant/charges` | comercio | Crea el cobro y devuelve el QR único |
| `GET` | `/v1/merchant/charges/:id` (`/events` = SSE) | comercio | Estado del cobro |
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
- **Límites por IP** en login, registro, alta de monedero y push CoDi (`RATE_LIMIT`). Detrás de un proxy (ngrok, ALB) pon `TRUST_PROXY=true`; con la API expuesta directo, `false`.
- **Producción** (`ENVIRONMENT=production`) se niega a arrancar con `CORS_ORIGINS=*`, sin HTTPS, con datos demo o con los límites apagados. Web y API deben compartir sitio (mismo dominio o subdominios) para que la cookie viaje.
- **Servidor de la app.** El servidor por defecto se fija al compilar (`PUENTE_API_URL`). En desarrollo la web acepta `?api=` y el botón «Cambiar servidor» con cualquier origen http(s). En producción (`__DEV__` falso) la app **ignora `?api=` y cualquier valor guardado** que no esté en `EXPO_PUBLIC_ALLOWED_API_ORIGINS` (orígenes https separados por comas, también al compilar) y oculta el botón. Sin esto, un enlace manipulado podría mandar el celular y el PIN a otro servidor.
- La llave privada del monedero del cliente **no debe vivir en un navegador**: el monedero es de la app nativa.

## Pruebas

```bash
make test        # api: tsc + vitest contra Postgres · app: tsc + node --test
```

25 pruebas del backend: registro de comercios, QR único, pago con datos, webhook y duplicados, recargas que esperan al comercio, rechazo y cancelación, pago sin datos, doble cobro, contador reusado, saldo insuficiente, comercio ajeno, historial de ambos lados y el cliente de pey en vivo (con `fetch` simulado).

## Limitaciones conocidas

- **Llave del cliente:** vive en SecureStore y la biometría protege el pago, no la llave. Para producción va en Secure Enclave / StrongBox con Key Attestation.
- **Devoluciones:** los cobros pagados dos veces quedan en `needs_refund` y se devuelven a mano.
- **Escala:** el SSE es en memoria con un solo proceso de `api`; con réplicas hay que pasar a `LISTEN/NOTIFY`.
- **Fuera de alcance:** el caso en que ninguno de los dos tiene internet.
- **Regulación:** el saldo es de circuito cerrado y el dinero va directo al comercio. Un saldo usable en varios comercios requeriría licencia IFPE o un banco socio.
