# Puente — CoDi aunque el cliente no tenga datos

Pagos CoDi para comercios mexicanos con **un solo QR** que sirve en dos casos:

- **Los dos tienen internet.** El cliente escanea el QR con la cámara, sin instalar nada, y paga con CoDi directo de su cuenta desde la app de su banco. El comercio ve "Pagado" al instante (webhook de pey).
- **El cliente no tiene datos y el comercio sí.** El celular del cliente verifica el QR sin red, firma el pago con su llave P-256 y muestra un QR. El comercio lo escanea y el backend valida y descuenta del saldo precargado, todo en una sola transacción. El cliente se lleva un recibo firmado que también lee sin red.
- **Saldo de circuito cerrado.** El saldo se recarga con CoDi y solo se gasta en el comercio donde se recargó, como una tarjeta de regalo. Así no se custodian fondos de terceros.
- **Interfaz bilingüe.** `es-MX` por defecto y `en-US`, con el mismo sistema de diseño plano de ROSS.

El plan completo (fases hasta la entrega del 12 de diciembre, riesgos y guion del video) está en [`docs/PLAN.md`](docs/PLAN.md).

## Arranque rápido

```bash
docker compose up
```

No necesitas un `.env`. En el primer arranque se crea la base de datos, se aplican las migraciones y se cargan los comercios de demo.

| Servicio | URL |
|---|---|
| API | http://localhost:8000 |
| Página de pago (flujo A) | `http://localhost:8000/p/<chargeId>` |
| Banco de prueba (sandbox) | `http://localhost:8000/sandbox/codi/<ref>` |
| Postgres 16 | `localhost:5432` · usuario/contraseña `puente` / `puente` |

**API keys de demo**

| Comercio | Slug | API key |
|---|---|---|
| Agua Pura La Esquina | `agua-esquina` | `dev-agua-esquina-key` |
| Tortillería Lupita | `tortilleria-lupita` | `dev-tortilleria-lupita-key` |

### App (Expo)

```bash
cd app
npm install
npx expo start
```

La app usa cámara, SecureStore y biometría, así que necesita un **development build** (`npx expo run:android`, o `eas build --profile development`). Expo Go no incluye la autenticación con Face ID. En la pantalla de inicio, toca **Servidor** y pon la IP de tu laptop en la red Wi-Fi (`make lan`), no `localhost`. Pon el mismo origen en `PUBLIC_API_URL` para que los QR apunten ahí.

### Pruébalo

1. **Comercio.** En un celular entra a **Soy comercio** con `dev-agua-esquina-key`, teclea $45 y toca **Cobrar**.
2. **Flujo A (con datos).** Con otro celular, escanea el QR con la cámara normal. Se abre la página de pago; toca **Pagar con la app de mi banco** y luego **Aprobar** en el banco de prueba. La pantalla del comercio cambia a *Pagado · Con CoDi*.
3. **Recarga.** En **Soy cliente**, toca **Activar mi monedero** y luego **Recargar** $100 en Agua Pura La Esquina. Aprueba en el banco de prueba.
4. **Flujo B (sin datos).** Pon el celular del cliente en **modo avión**. El comercio genera un cobro nuevo; el cliente toca **Pagar**, escanea el QR, confirma con huella y muestra su QR de pago. El comercio toca **Cliente sin datos: escanear su pago**. El saldo se descuenta y el cliente escanea el recibo para ver su saldo nuevo.

## Arquitectura

```
                   ┌──────────── QR único: https://api/p/<id>#<solicitud firmada> ───────────┐
                   │                                                                          │
celular con datos ─┴─► /p/<id> (página web) ──► pey: Mensaje de Cobro ──► app del banco ──► SPEI
                                                                                         │
                                         webhook firmado (HMAC) ◄────────────────────────┘
                                                   │
app comercio ◄── estado (polling / SSE) ── api (Fastify, :8000) ──► db (Postgres 16)
     ▲                                             ▲
     │ escanea el QR de pago                       │ POST /redeem (el comercio tiene internet)
     └───────── celular SIN datos: verifica la solicitud offline, firma el pago (ES256)
```

| Servicio | Rol |
|---|---|
| `db` | Postgres 16. También crea `puente_test` para las pruebas. |
| `migrate` | Contenedor de una sola ejecución: migraciones SQL y luego el seed. `api` espera a que termine con 0. |
| `api` | Node 22 + Fastify 5 + `pg`, con recarga en caliente (`tsx watch`). |

### Backend (`backend/`)

- `migrations/*.sql`: esquema. Montos siempre en centavos (`bigint`). El saldo es por `(wallet, merchant)` y tiene `CHECK >= 0`. `UNIQUE (wallet_id, counter)` garantiza que un contador nunca se acepta dos veces.
- `src/crypto/jws.ts`: JWS compacto ES256 con firmas `r||s` de 64 bytes, el mismo formato que produce la app con `@noble/curves`.
- `src/crypto/issuer.ts`: llave del emisor, con la que se firman solicitudes y recibos. En desarrollo se genera y guarda en Postgres; en producción va en un KMS.
- `src/pey/`: frontera con pey. `SandboxPey` (sin red, con banco de prueba) y `LivePey`. ⚠️ Las rutas y campos de `LivePey` son provisionales y hay que ajustarlos a la documentación de pey.
- `src/services/charges.ts`: crea cobros, `redeemWalletPayment` (flujo B, atómico) y `applyPeyEvent` (webhook idempotente, con cobro doble marcado `needs_refund`).
- Los errores devuelven códigos estables (`{"error": {"code": "errors.insufficient_balance"}}`) que la app traduce. Es el mismo contrato de ROSS.

| Método | Ruta | Quién | Para qué |
|---|---|---|---|
| `POST` | `/v1/merchant/charges` | comercio | Crea el cobro y devuelve el QR único |
| `GET` | `/v1/merchant/charges/:id` (`/events` = SSE) | comercio | Estado del cobro |
| `POST` | `/v1/merchant/charges/:id/redeem` | comercio | Flujo B: valida el pago firmado y descuenta |
| `GET` | `/p/:id` · `POST /p/:id/codi` | público | Flujo A: página de pago y Mensaje de Cobro |
| `POST` | `/v1/wallets` | app | Registra la llave pública del monedero |
| `GET` | `/v1/wallets/me/balances` | app (`X-Wallet-Auth`) | Saldos por comercio |
| `POST` | `/v1/wallets/me/topups` | app (`X-Wallet-Auth`) | Recarga por CoDi |
| `POST` | `/v1/webhooks/pey` | pey | Confirma pagos (firma HMAC sobre el cuerpo crudo) |
| `GET` | `/v1/issuer/jwks` | app | Llave pública del emisor, que la app fija |

### App (`app/`)

- `src/app/`: pantallas con Expo Router. `cliente/` (saldo, escanear, pagar, recargar) y `comercio/` (teclado, cobro con QR, escaneo del pago).
- `src/lib/jws.ts`: firma y verificación sin red. Es TypeScript puro, así que se prueba con `node --test`.
- `src/lib/wallet.ts`: llave en SecureStore, biometría antes de cada pago, contador persistido antes de mostrar el QR y caché de saldo.
- `src/i18n/messages.ts`: una sola tabla con es-MX y en-US, para que las llaves no se desincronicen.

## Sistema de diseño

Es el mismo de ROSS: diseño plano, sin sombras, degradados ni blur. La jerarquía sale de la escala, el peso y bloques de color sólido. Los tokens viven una sola vez en `app/src/theme.ts` (copiados de `ROSS/frontend/src/styles/globals.css`) y las páginas del backend usan los mismos valores en `src/routes/html.ts`.

- **Paleta:** blanco `#FFFFFF`, tinta `#111827`, primario `#3B82F6`, esmeralda `#10B981`, ámbar `#F59E0B`, gris claro `#F3F4F6`, borde `#E5E7EB`.
- **Accesibilidad:** el texto blanco va sobre `primaryStrong` `#2563EB` (5.2:1). Los bloques esmeralda y ámbar llevan texto tinta.
- **Tipografía:** Outfit 400–800. Títulos en 800 con tracking `-0.02em`, y etiquetas en mayúsculas con tracking amplio (`Eyebrow`).
- **Interacción:** al presionar, el elemento cambia de color y escala a 0.97 (el equivalente táctil de `hover:scale-105`). No se usa `elevation`.
- **Marca:** dos bloques (cliente y comercio) unidos por un arco, el puente. Es la misma geometría plana del logo de ROSS.

## Pruebas

```bash
make test        # api: tsc + vitest contra Postgres · app: tsc + node --test
make test-api    # 13 pruebas: interoperabilidad ES256 Node <-> noble, QR único, flujo A con webhook,
                 # firma de webhook y duplicados, recarga, flujo B, doble cobro, contador reusado,
                 # saldo insuficiente, comercio ajeno, CoDi después del saldo -> needs_refund
make test-app    # base64url, verificación de firmas high-S de Node, parseo del QR
```

Otros comandos: `make up`, `make down`, `make reset` (borra los volúmenes), `make logs`, `make psql`, `make lan`.

## Limitaciones conocidas y siguientes pasos

- **pey live:** `LivePey` tiene endpoints provisionales, y el hackatón solo evalúa integraciones en producción. Es lo primero del plan.
- **Llave del cliente:** hoy vive en SecureStore y la biometría protege el pago, no la llave. Para producción hay que generarla en el Secure Enclave o StrongBox con un módulo nativo y agregar Key Attestation.
- **Devoluciones:** los cobros pagados dos veces quedan en `needs_refund` y se devuelven a mano.
- **Escala:** el SSE de estado es en memoria, con un solo proceso de `api`. Con varias réplicas hay que pasar a `LISTEN/NOTIFY`.
- **Fuera de alcance:** el caso en que ninguno de los dos tiene internet. Está diseñado (certificados de saldo y sincronización posterior) pero no implementado.
- **Regulación:** el saldo es de circuito cerrado. Un saldo usable en varios comercios requiere licencia de fondos de pago electrónico (IFPE) o un banco socio.
