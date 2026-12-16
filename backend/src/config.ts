import { z } from "zod";

const schema = z.object({
  ENVIRONMENT: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(8000),
  // Tablero único de DynamoDB (ver src/ddb.ts). En AWS lo pone el stack de CDK.
  TABLE_NAME: z.string().default("puente"),
  // Solo para desarrollo y pruebas: DynamoDB Local. Vacío = DynamoDB de verdad con el rol de la Lambda.
  DDB_ENDPOINT: z.string().default(""),
  PUBLIC_API_URL: z.string().default("http://localhost:8000"),
  // Origins allowed to call the API from a browser (the Expo web build). "*" in dev; native apps ignore CORS.
  CORS_ORIGINS: z.string().default("*"),
  LOG_JSON: z.stringbool().default(false),
  // true only behind a proxy you control (ALB, Caddy, ngrok): then X-Forwarded-For gives the real client IP.
  // If the API is exposed directly it must stay false, or clients could forge their IP and dodge rate limits.
  TRUST_PROXY: z.stringbool().default(false),
  // Per-IP limits on login, signup and CoDi push (security.ts).
  RATE_LIMIT: z.stringbool().default(true),
  // De dónde sale la IP del cliente para esos límites. Vacío = la conexión misma (req.ip).
  // Detrás de CloudFront va "cloudfront-viewer-address": CloudFront lo reescribe en cada petición,
  // así que no se puede falsificar (X-Forwarded-For sí: el cliente manda el primer valor).
  CLIENT_IP_HEADER: z.string().default(""),
  // A merchant session unused for this many days stops working.
  SESSION_TTL_DAYS: z.coerce.number().min(1).default(30),

  // Vigencia de cada cobro (segundos). pey pide al menos 360 s para QR y push CoDi.
  CHARGE_TTL_S: z.coerce.number().min(60).default(600),
  // Ventana aceptada para el header X-Wallet-Auth (segundos).
  TOPUP_APPROVAL_TTL_S: z.coerce.number().min(60).default(900),
  WALLET_AUTH_MAX_AGE_S: z.coerce.number().default(300),
  // Cada cuánto se consulta a pey el estado de los cobros pendientes (respaldo si el webhook no llega). 0 = apagado.
  PEY_POLL_INTERVAL_S: z.coerce.number().min(0).default(5),

  // Modo de prueba: producción endurecida (cookies __Host-, HSTS, CORS estricto, límites) pero con
  // el banco simulado en vez de pey. Para enseñar la app y recorrer los dos flujos sin mover dinero.
  // No convive con PEY_MODE=live: o es prueba, o es de verdad.
  TEST_MODE: z.stringbool().default(false),

  // pey: "sandbox" simula CoDi localmente; "live" llama al API real (https://docs.pey.mx).
  PEY_MODE: z.enum(["sandbox", "live"]).default("sandbox"),
  PEY_API_URL: z.string().default("https://api.pey.mx"),
  PEY_API_KEY: z.string().default(""),
  // Secreto del webhook (whsec_...) que da el portal de pey al crear el webhook. Vacío = webhook apagado
  // (los pagos se confirman consultando a pey cada PEY_POLL_INTERVAL_S).
  PEY_WEBHOOK_SECRET: z.string().default(""),

  SEED_DEMO_DATA: z.stringbool().default(true),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg = schema.parse(env);
  // Sin PEY_API_KEY la API arranca igual (se despliega primero y la llave se pone después, en SSM):
  // las llamadas a pey fallan con errors.pey_unauthorized y /health lo reporta como `pey: unauthorized`.
  if (cfg.TEST_MODE && cfg.PEY_MODE === "live") throw new Error("TEST_MODE no puede ir con PEY_MODE=live");
  if (cfg.ENVIRONMENT === "production") {
    if (!cfg.TEST_MODE && cfg.PEY_MODE !== "live") throw new Error("PEY_MODE must be 'live' in production (o TEST_MODE=true)");
    if (!cfg.PUBLIC_API_URL.startsWith("https://")) throw new Error("PUBLIC_API_URL must be https");
    if (cfg.SEED_DEMO_DATA && !cfg.TEST_MODE) throw new Error("SEED_DEMO_DATA must be false in production");
    if (cfg.CORS_ORIGINS.split(",").some((o) => o.trim() === "*")) throw new Error("CORS_ORIGINS must list explicit origins in production");
    if (!cfg.RATE_LIMIT) throw new Error("RATE_LIMIT must stay on in production");
  }
  return cfg;
}
