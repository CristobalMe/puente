import Fastify from "fastify";
import type { Config } from "./config.js";
import type { Ctx } from "./context.js";
import { loadIssuer } from "./crypto/issuer.js";
import { K, type Ddb } from "./ddb.js";
import { AppError, installErrorHandlers } from "./errors.js";
import { createPey } from "./pey/client.js";
import type { PeyClient } from "./pey/types.js";
import { DdbLimiter, installSecurity, RateLimiter, type Limiter } from "./security.js";
import { healthRoutes } from "./routes/health.js";
import { merchantRoutes } from "./routes/merchant.js";
import { payRoutes } from "./routes/pay.js";
import { sandboxRoutes } from "./routes/sandbox.js";
import { walletRoutes } from "./routes/wallets.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { startPoller } from "./services/poller.js";

/** Comercios con cuenta de banco simulada: dejan de poder cobrar en cuanto se arranca en vivo. */
async function neutralizeSandboxMerchants(ctx: Ctx) {
  const demo = await ctx.db.query<{ id: string }>({
    index: "GSI1",
    pk: "MERCHANTS",
    filter: "bank_status = :active AND (attribute_not_exists(bank_account_id) OR begins_with(bank_account_id, :sbx))",
    values: { ":active": "ACTIVE", ":sbx": "sbx_" },
  });
  for (const m of demo) {
    await ctx.db.update(
      K.merchant(m.id),
      "SET bank_status = :none, bank_error = :msg",
      { ":none": "NONE", ":msg": "Registra tu CLABE para recibir pagos", ":active": "ACTIVE" },
      { condition: "bank_status = :active" },
    );
    ctx.log.warn({ merchant: m.id }, "sandbox merchant cannot charge in live mode");
  }
}

export async function buildApp(
  cfg: Config,
  db: Ddb,
  overrides: { pey?: PeyClient; noPoller?: boolean; limiter?: Limiter } = {},
) {
  const app = Fastify({
    logger: cfg.ENVIRONMENT === "test" ? false : cfg.LOG_JSON ? true : { transport: undefined, level: "info" },
    genReqId: () => crypto.randomUUID(),
    bodyLimit: 64 * 1024,
    trustProxy: cfg.TRUST_PROXY,
  });
  installErrorHandlers(app);
  // Los contadores por IP se comparten en DynamoDB: con Lambda cada petición puede caer en otro proceso.
  const limiter = overrides.limiter ?? (cfg.ENVIRONMENT === "test" ? new RateLimiter() : new DdbLimiter(db));
  installSecurity(app, cfg, limiter);

  // CORS for the Expo web build. Native apps don't send Origin and are unaffected.
  const allowed = cfg.CORS_ORIGINS.split(",").map((o) => o.trim());
  app.addHook("onRequest", (req, reply, done) => {
    const origin = req.headers.origin;
    if (origin && (allowed.includes("*") || allowed.includes(origin))) {
      // Credentials (the session cookie) require the exact origin, never "*".
      reply.header("access-control-allow-origin", origin);
      reply.header("access-control-allow-credentials", "true");
      reply.header("vary", "origin");
      reply.header(
        "access-control-allow-headers",
        "authorization, content-type, x-wallet-auth, x-puente-session, x-puente-csrf, ngrok-skip-browser-warning",
      );
      reply.header("access-control-allow-methods", "GET, POST, OPTIONS");
      reply.header("access-control-max-age", "600");
      if (req.method === "OPTIONS") return reply.code(204).send();
    }
    done();
  });

  const ctx: Ctx = { cfg, db, issuer: await loadIssuer(db), pey: overrides.pey ?? createPey(cfg), limiter, log: app.log };

  // JSON parser that keeps the raw body (webhook signatures are computed over the exact bytes)
  // and accepts empty bodies.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    req.rawBody = body as string;
    try {
      done(null, body === "" ? {} : JSON.parse(body as string));
    } catch {
      done(new AppError("errors.bad_request", 400), undefined);
    }
  });
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) =>
    done(null, Object.fromEntries(new URLSearchParams(body as string))),
  );

  await app.register(async (a) => healthRoutes(a, ctx));
  await app.register(async (a) => merchantRoutes(a, ctx));
  await app.register(async (a) => walletRoutes(a, ctx));
  await app.register(async (a) => payRoutes(a, ctx));
  await app.register(async (a) => webhookRoutes(a, ctx));
  if (ctx.pey.mode === "sandbox") await app.register(async (a) => sandboxRoutes(a, ctx));

  // Un comercio de demo (cuenta "sbx_...") no puede cobrar de verdad: si esto arranca en vivo,
  // se le quita el permiso. Así, al volver de modo de prueba a producción, nadie queda cobrando
  // contra una CLABE que no existe. (Lo mismo hacía la versión con Postgres, en SQL.)
  if (ctx.pey.mode === "live") await neutralizeSandboxMerchants(ctx);

  if (!overrides.noPoller) {
    const stop = startPoller(ctx, (o, msg) => app.log.info(o, msg));
    app.addHook("onClose", async () => stop());
  }

  return { app, ctx };
}
