import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";
import { AppError } from "../errors.js";
import { settlePayment } from "../services/charges.js";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
  }
}

const PAID = new Set(["codi.qr.payment_received", "codi.pn.payment_received"]);

/**
 * pey -> Puente. Signed with Standard Webhooks; the signature is checked over the exact raw body
 * (kept by the JSON parser in app.ts) before anything is parsed or trusted.
 * Register https://<public origin>/v1/webhooks/pey in portal.pey.mx → Desarrollador, and put the
 * secret it shows (whsec_...) in PEY_WEBHOOK_SECRET.
 */
export async function webhookRoutes(app: FastifyInstance, ctx: Ctx) {
  app.post("/v1/webhooks/pey", async (req) => {
    if (!ctx.cfg.PEY_WEBHOOK_SECRET) throw new AppError("errors.webhook_disabled", 503);
    if (!ctx.pey.verifyWebhook(req.rawBody ?? "", req.headers)) throw new AppError("errors.webhook_bad_signature", 401);
    const event = ctx.pey.parseWebhook(req.body);
    if (!PAID.has(event.type)) return { ok: true, outcome: "ignored" };

    const ref = event.reference
      ? { paymentRequestId: event.reference }
      : { providerRef: event.codiQrId ?? event.transactionId };
    const out = await settlePayment(ctx, ref, event.transactionId, event.amountCents);
    req.log.info({ webhookId: req.headers["webhook-id"], type: event.type, outcome: out.outcome }, "pey webhook");
    return { ok: true, outcome: out.outcome };
  });
}
