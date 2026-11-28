import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";

export async function healthRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/health/live", async () => ({ ok: true }));

  app.get("/health", async (_req, reply) => {
    try {
      await ctx.db.query("SELECT 1");
      return { ok: true, db: "ok", pey_mode: ctx.pey.mode, issuer_kid: ctx.issuer.kid };
    } catch {
      return reply.status(503).send({ ok: false, db: "down" });
    }
  });

  // The app pins this key: it is what lets a phone with no signal verify a merchant QR.
  app.get("/v1/issuer/jwks", async () => ({ keys: [ctx.issuer.publicJwk] }));
}
