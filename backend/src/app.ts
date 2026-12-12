import Fastify from "fastify";
import type { Config } from "./config.js";
import type { Ctx } from "./context.js";
import { loadIssuer } from "./crypto/issuer.js";
import type { Db } from "./db.js";
import { AppError, installErrorHandlers } from "./errors.js";
import { createPey } from "./pey/client.js";
import type { PeyClient } from "./pey/types.js";
import { installSecurity } from "./security.js";
import { healthRoutes } from "./routes/health.js";
import { merchantRoutes } from "./routes/merchant.js";
import { payRoutes } from "./routes/pay.js";
import { sandboxRoutes } from "./routes/sandbox.js";
import { walletRoutes } from "./routes/wallets.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { ChargeEvents } from "./services/events.js";
import { startPoller } from "./services/poller.js";

export async function buildApp(cfg: Config, db: Db, overrides: { pey?: PeyClient; noPoller?: boolean } = {}) {
  const app = Fastify({
    logger: cfg.ENVIRONMENT === "test" ? false : cfg.LOG_JSON ? true : { transport: undefined, level: "info" },
    genReqId: () => crypto.randomUUID(),
    bodyLimit: 64 * 1024,
    trustProxy: cfg.TRUST_PROXY,
  });
  installErrorHandlers(app);
  installSecurity(app, cfg);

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

  const ctx: Ctx = { cfg, db, issuer: await loadIssuer(db), pey: overrides.pey ?? createPey(cfg), events: new ChargeEvents(), log: app.log };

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

  if (ctx.pey.mode === "live") {
    // Merchants without a real pey bank account (demo/sandbox data) can't receive live payments.
    await db.query(
      `UPDATE merchants SET bank_status = 'NONE', bank_error = 'Registra tu CLABE para recibir pagos'
       WHERE bank_status = 'ACTIVE' AND (bank_account_id IS NULL OR bank_account_id LIKE 'sbx_%')`,
    );
  }

  if (!overrides.noPoller) {
    const stop = startPoller(ctx, (o, msg) => app.log.info(o, msg));
    app.addHook("onClose", async () => stop());
  }

  return { app, ctx };
}
