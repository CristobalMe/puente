# Plan · Puente para Hackatón México 2026

**Objetivo:** demostrar en vivo un cobro CoDi completo con un solo QR, primero con un cliente con datos y después con el mismo cliente en modo avión.

**Fechas que mandan** (hora CDMX): la postulación cierra el **10 de diciembre, 23:59**, la entrega el **12 de diciembre, 23:59** y los resultados salen el 14.

**Criterios de evaluación:** uso de CoDi y del API de pey (30%), impacto (25%), ejecución técnica (15%), experiencia y diseño (15%) y originalidad (15%).

---

## 1. Alcance

| Dentro | Fuera |
|---|---|
| Flujo A: los dos con internet, CoDi directo de la cuenta | Ninguno de los dos con internet |
| Flujo B: cliente sin datos, comercio con datos, saldo precargado | Saldo usable en varios comercios (requiere licencia IFPE) |
| Recarga de saldo por CoDi en circuito cerrado | Devoluciones automáticas (quedan en `needs_refund`) |
| App Expo con modo cliente y modo comercio | Wi-Fi puente (queda como idea en el pitch) |
| Backend Node + Postgres con Docker Compose | Llave en Secure Enclave con módulo nativo |

**Reglas del hackatón que condicionan el diseño:**
- Hay que generar al menos un Mensaje de Cobro CoDi y reaccionar a su resultado.
- La integración tiene que funcionar en el ambiente productivo de pey.
- Los cobros a favor de terceros están prohibidos, y las entidades financieras requieren autorización. Por eso el saldo es por comercio y el dinero de la recarga le llega directo a ese comercio.

## 2. Flujos

### 0 · Cobro (igual en los dos casos)
```
Comercio → API: POST /v1/merchant/charges {amount_cents}
API: crea charge + nonce, firma puente.req (ES256, llave del emisor)
Comercio muestra QR = https://api/p/<id>#<puente.req>
```
El fragmento después de `#` nunca llega al servidor. Solo lo lee la app del cliente, y lo verifica sin red con la llave fijada.

### A · Los dos con internet
```
Cliente escanea con la cámara → GET /p/<id>
POST /p/<id>/codi → pey crea Mensaje de Cobro
Cliente aprueba en la app de su banco → SPEI
pey → POST /v1/webhooks/pey (HMAC) → charge.paid (codi)
Comercio ve "Pagado" (polling / SSE)
```

### B · Cliente sin internet, comercio con internet
```
(antes, con datos) App registra su llave y recarga saldo por CoDi
App escanea el mismo QR → verifica puente.req sin red → muestra comercio y monto
Biometría → contador+1 (persistido) → firma puente.pay → QR de pago
Comercio escanea → POST /v1/merchant/charges/<id>/redeem
API, en una transacción: firma, nonce, monto, vigencia, contador único, saldo >= monto
API → puente.rcpt firmado → comercio lo muestra → app actualiza saldo sin red
```

### Casos borde ya cubiertos
- **CoDi y saldo pagan el mismo cobro:** gana el primero; el CoDi que llega después queda en `needs_refund`.
- **Webhook repetido:** se ignora (`webhook_events`).
- **Contador repetido o pago reusado:** `409`.
- **Saldo insuficiente, monto alterado o comercio ajeno:** se rechaza.
- **Cobro vencido:** a los 3 minutos (`CHARGE_TTL_S`).

## 3. Cronograma

| Fecha | Entregable | Hecho cuando… |
|---|---|---|
| **sáb 29 – dom 30 nov** | **Acceso a pey.** Registro en el portal, credenciales de producción a nombre de un integrante mayor de edad, CLABE de una institución del SPEI. Leer la documentación y llenar las preguntas abiertas de la sección 6. | Un `curl` crea un Mensaje de Cobro real |
| **lun 1 dic** | **`LivePey` real.** Ajustar ruta, campos y firma del webhook en `backend/src/pey/client.ts` y `parseWebhook`. | Las pruebas pasan con un *fake* que reproduce el payload real |
| **mar 2 dic** | **Deploy público con HTTPS**, para que pey alcance el webhook y los QR abran en cualquier celular. VPS + Caddy, o Fly/Railway con Postgres administrado. `PEY_MODE=live`. | Flujo A cobra $1 real de punta a punta |
| **mié 3 dic** | **Development build de Android** (`eas build --profile development`). Probar cámara, SecureStore y biometría en dos celulares reales. | La app abre, activa el monedero y escanea |
| **jue 4 dic** | **Recarga real y flujo B** en producción con el celular del cliente en modo avión. | $10 recargados y $5 pagados sin datos |
| **vie 5 dic** | **Pulido de UX** (mensajes de error, estados vacíos, accesibilidad) y prueba con un comercio real (tiendita o purificadora). | Una persona ajena completa el flujo sin ayuda |
| **sáb 6 – dom 7 dic** | **Endurecimiento:** rate limit en `/redeem`, `/p/:id/codi` y webhooks; logs JSON; alertas de `needs_refund`; respaldo de Postgres. | Checklist de seguridad (sección 5) en verde |
| **lun 8 dic** | **Grabar el video** (≤3 min, guion en la sección 7). | Video final exportado |
| **mar 9 dic** | **Textos de entrega:** descripción de ≤500 palabras de cómo se usa el API de pey, instrucciones de prueba de ≤1000 palabras, credenciales de prueba y declaración de componentes previos o de terceros. | Revisados por todo el equipo |
| **mié 10 dic** | **Postulación** antes de las 23:59. | Confirmación del portal |
| **jue 11 dic** | Buffer: arreglos y una segunda toma del video si hace falta. | — |
| **vie 12 dic** | **Entrega** antes de las 23:59 con demo pública, video, textos y lista de integrantes. | Confirmación del portal |

## 4. Equipo sugerido (de 2 a 4 personas)

| Rol | Responsable de |
|---|---|
| Backend | `LivePey`, deploy, webhooks, endurecimiento |
| App | Development build, pantallas, pruebas en dispositivos |
| Producto y diseño | Prueba con comercio real, textos, video, pitch |
| (opcional) Hardware | Máquina de agua con ESP32 que reacciona al pago, para la demo en vivo |

## 5. Seguridad: checklist antes de entregar

- [x] La firma del webhook se verifica sobre el cuerpo crudo y con comparación en tiempo constante. *(hecho)*
- [x] El webhook es idempotente por `event_id`. *(hecho)*
- [x] `redeem` es atómico: `FOR UPDATE` sobre el cobro, `UPDATE … WHERE balance >= amt` y `UNIQUE (wallet_id, counter)`. *(hecho)*
- [x] Las API keys de comercio se guardan solo como hash. *(hecho)* Falta: rotarlas desde un panel.
- [ ] Rate limit en `/redeem`, `/p/:id/codi`, `/v1/wallets` y `/v1/webhooks/pey`.
- [x] `ENVIRONMENT=production` hace que la API se niegue a arrancar con sandbox, con un secreto de webhook corto o sin HTTPS. *(hecho)*
- [ ] La llave del emisor sale de Postgres y pasa a un KMS, o como mínimo se rota antes de la demo.
- [x] La app fija la llave del emisor por `kid` y la actualiza solo cuando está en línea. *(hecho)*
- [x] El contador se persiste antes de mostrar el QR. *(hecho)*

## 6. Preguntas abiertas para pey (resolver el 29–30 de noviembre)

1. Endpoint y campos para crear un Mensaje de Cobro: monto, concepto, referencia y vigencia.
2. Si existen el modo enlace de pago, el push al celular o los dos. ¿Qué devuelve cada uno?
3. Formato del webhook: estructura, estados (`paid`, `rejected`, `expired`), header de firma y algoritmo.
4. Si un comercio puede conectar su propia cuenta de pey, para que el dinero de cada comercio le llegue directo y se cumpla la regla de terceros.
5. Límites de uso del API y montos mínimo y máximo por cobro.
6. Requisitos de alta para comercios informales sin RFC.

## 7. Guion del video (≤3 min)

| Tiempo | Escena |
|---|---|
| 0:00–0:20 | **Problema.** La tiendita cobra en efectivo porque la mitad de sus clientes no tienen datos. |
| 0:20–0:50 | **Flujo A.** El comercio teclea $45 y muestra el QR. El cliente lo escanea con la cámara, paga desde su banco y el comercio ve *Pagado · Con CoDi*. Se muestra el Mensaje de Cobro en pey y el webhook en los logs. |
| 0:50–1:20 | **Recarga.** El cliente recarga $100 por CoDi en ese comercio. |
| 1:20–2:20 | **Flujo B.** Se ve el modo avión en el celular del cliente. Escanea el mismo tipo de QR, confirma con huella y el comercio escanea su pago. *Pagado · Con saldo*, recibo y saldo nuevo, todo sin datos en el cliente. |
| 2:20–2:45 | **Seguridad en 3 frases:** el QR es auténtico sin red, el doble gasto es imposible porque el servidor manda, y el saldo solo se usa en ese comercio. |
| 2:45–3:00 | **Visión:** si Banxico estandariza CoDi por proximidad con una credencial bancaria, el saldo se sustituye por la cuenta y la arquitectura no cambia. |

## 8. Riesgos

| Riesgo | Mitigación |
|---|---|
| El API de pey no se parece a lo supuesto | Todo lo específico de pey vive en `src/pey/`. Se ajusta en un día sin tocar los flujos. |
| Webhooks que no llegan (red o firma) | Deploy temprano (2 de diciembre). Endpoint de estado y reintentos de pey. Logs con `outcome`. |
| Biometría o cámara que no funcionan en Expo Go | Development build desde el 3 de diciembre. |
| Los jueces lo vean como "custodia de fondos" | Circuito cerrado explícito en el pitch y en el texto de entrega, y el dinero va directo al comercio. |
| Demo en vivo sin señal en el lugar | Video de respaldo. El flujo B por diseño solo necesita la red del comercio, y se puede llevar un hotspot. |
