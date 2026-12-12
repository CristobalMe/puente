import { z } from "zod";

const schema = z.object({
  ENVIRONMENT: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(8000),
  DATABASE_URL: z.string().default("postgres://puente:puente@localhost:5432/puente"),
  PUBLIC_API_URL: z.string().default("http://localhost:8000"),
  // Origins allowed to call the API from a browser (the Expo web build). "*" in dev; native apps ignore CORS.
  CORS_ORIGINS: z.string().default("*"),
  LOG_JSON: z.stringbool().default(false),
  // true only behind a proxy you control (ALB, Caddy, ngrok): then X-Forwarded-For gives the real client IP.
  // If the API is exposed directly it must stay false, or clients could forge their IP and dodge rate limits.
  TRUST_PROXY: z.stringbool().default(false),
  // Per-IP limits on login, signup and CoDi push (security.ts).
  RATE_LIMIT: z.stringbool().default(true),
  // A merchant session unused for this many days stops working.
  SESSION_TTL_DAYS: z.coerce.number().min(1).default(30),

  // Vigencia de cada cobro (segundos). pey pide al menos 360 s para QR y push CoDi.
  CHARGE_TTL_S: z.coerce.number().min(60).default(600),
  // Ventana aceptada para el header X-Wallet-Auth (segundos).
  TOPUP_APPROVAL_TTL_S: z.coerce.number().min(60).default(900),
  WALLET_AUTH_MAX_AGE_S: z.coerce.number().default(300),
  // Cada cuánto se consulta a pey el estado de los cobros pendientes (respaldo si el webhook no llega). 0 = apagado.
  PEY_POLL_INTERVAL_S: z.coerce.number().min(0).default(5),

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
  if (cfg.PEY_MODE === "live" && !cfg.PEY_API_KEY) throw new Error("PEY_API_KEY is required when PEY_MODE=live");
  if (cfg.ENVIRONMENT === "production") {
    if (cfg.PEY_MODE !== "live") throw new Error("PEY_MODE must be 'live' in production");
    if (!cfg.PUBLIC_API_URL.startsWith("https://")) throw new Error("PUBLIC_API_URL must be https");
    if (cfg.SEED_DEMO_DATA) throw new Error("SEED_DEMO_DATA must be false in production");
    if (cfg.CORS_ORIGINS.split(",").some((o) => o.trim() === "*")) throw new Error("CORS_ORIGINS must list explicit origins in production");
    if (!cfg.RATE_LIMIT) throw new Error("RATE_LIMIT must stay on in production");
  }
  return cfg;
}
