import Fastify from "fastify";
import type { Config } from "./config.js";
import type { Ctx } from "./context.js";
import { loadIssuer } from "./crypto/issuer.js";
import type { Db } from "./db.js";
import { AppError, installErrorHandlers } from "./errors.js";
import { createPey } from "./pey/client.js";
import type { PeyClient } from "./pey/types.js";
import { healthRoutes } from "./routes/health.js";
import { merchantRoutes } from "./routes/merchant.js";
import { payRoutes } from "./routes/pay.js";
import { sandboxRoutes } from "./routes/sandbox.js";
import { walletRoutes } from "./routes/wallets.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { ChargeEvents } from "./services/events.js";

export async function buildApp(cfg: Config, db: Db, overrides: { pey?: PeyClient } = {}) {
  const app = Fastify({
    logger: cfg.ENVIRONMENT === "test" ? false : cfg.LOG_JSON ? true : { transport: undefined, level: "info" },
    genReqId: () => crypto.randomUUID(),
    bodyLimit: 64 * 1024,
  });
  installErrorHandlers(app);

  const ctx: Ctx = { cfg, db, issuer: await loadIssuer(db), pey: overrides.pey ?? createPey(cfg), events: new ChargeEvents() };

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

  return { app, ctx };
}
