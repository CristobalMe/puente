import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";
import { AppError } from "../errors.js";
import { applyPeyEvent } from "../services/charges.js";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
  }
}

/** pey → Puente. The signature is checked over the exact raw bytes before anything is parsed or trusted. */
export async function webhookRoutes(app: FastifyInstance, ctx: Ctx) {
  // `req.rawBody` is kept by the JSON parser in app.ts.
  app.post("/v1/webhooks/pey", async (req) => {
    const sig = req.headers[ctx.cfg.PEY_SIGNATURE_HEADER] as string | undefined;
    if (!ctx.pey.verifyWebhook(req.rawBody ?? "", sig)) throw new AppError("errors.webhook_bad_signature", 401);
    const event = ctx.pey.parseWebhook(req.body);
    const out = await applyPeyEvent(ctx, event, req.body);
    req.log.info({ event: event.eventId, outcome: out.outcome }, "pey webhook");
    return { ok: true, outcome: out.outcome };
  });
}
