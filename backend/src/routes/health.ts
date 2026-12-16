import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";
import { K } from "../ddb.js";

let peyCheck: { at: number; value: "ok" | "unauthorized" | "error" } | null = null;

export async function healthRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/health/live", async () => ({ ok: true }));

  app.get("/health", async (_req, reply) => {
    try {
      await ctx.db.get(K.issuer());
    } catch {
      return reply.status(503).send({ ok: false, db: "down" });
    }
    // Authenticated read-only call to pey (cached 60 s) so a bad or revoked API key shows up here.
    if (!peyCheck || peyCheck.at < Date.now() - 60_000) peyCheck = { at: Date.now(), value: await ctx.pey.checkAuth() };
    return {
      ok: peyCheck.value === "ok",
      db: "ok",
      pey_mode: ctx.pey.mode,
      // En modo de prueba el dinero no se mueve: el "banco" es /sandbox/codi/<ref>.
      test_mode: ctx.cfg.TEST_MODE,
      pey: peyCheck.value,
      webhook: ctx.cfg.PEY_WEBHOOK_SECRET ? "on" : "off (confirmación por consulta)",
      issuer_kid: ctx.issuer.kid,
    };
  });

  // The app pins this key: it is what lets a phone with no signal verify a merchant QR.
  app.get("/v1/issuer/jwks", async () => ({ keys: [ctx.issuer.publicJwk] }));
}
