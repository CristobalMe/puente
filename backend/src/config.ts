import { z } from "zod";

const schema = z.object({
  ENVIRONMENT: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(8000),
  DATABASE_URL: z.string().default("postgres://puente:puente@localhost:5432/puente"),
  PUBLIC_API_URL: z.string().default("http://localhost:8000"),
  // Origins allowed to call the API from a browser (the Expo web build). "*" in dev; native apps ignore CORS.
  CORS_ORIGINS: z.string().default("*"),
  LOG_JSON: z.stringbool().default(false),

  // Vigencia de cada solicitud de cobro (segundos).
  CHARGE_TTL_S: z.coerce.number().default(180),
  // Ventana aceptada para el header X-Wallet-Auth (segundos).
  WALLET_AUTH_MAX_AGE_S: z.coerce.number().default(300),

  // pey: "sandbox" simula CoDi localmente; "live" llama al API real.
  PEY_MODE: z.enum(["sandbox", "live"]).default("sandbox"),
  PEY_API_URL: z.string().default(""),
  PEY_API_KEY: z.string().default(""),
  PEY_WEBHOOK_SECRET: z.string().default("dev-webhook-secret"),
  PEY_SIGNATURE_HEADER: z.string().default("x-pey-signature"),

  SEED_DEMO_DATA: z.stringbool().default(true),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg = schema.parse(env);
  if (cfg.ENVIRONMENT === "production") {
    if (cfg.PEY_MODE !== "live") throw new Error("PEY_MODE must be 'live' in production");
    if (cfg.PEY_WEBHOOK_SECRET.length < 24) throw new Error("PEY_WEBHOOK_SECRET is too short");
    if (!cfg.PUBLIC_API_URL.startsWith("https://")) throw new Error("PUBLIC_API_URL must be https");
  }
  return cfg;
}
