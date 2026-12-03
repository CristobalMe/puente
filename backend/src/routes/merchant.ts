import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { requestOrigin } from "../origin.js";
import { sha256hex } from "../crypto/jws.js";
import { unauthorized } from "../errors.js";
import { createCharge, getCharge, publicCharge, redeemWalletPayment } from "../services/charges.js";

type Merchant = { id: string; name: string; slug: string };

async function merchantFromRequest(ctx: Ctx, req: FastifyRequest): Promise<Merchant> {
  const auth = req.headers.authorization ?? "";
  const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!key) throw unauthorized();
  const m = (await ctx.db.query("SELECT id, name, slug FROM merchants WHERE api_key_hash = $1", [sha256hex(key)])).rows[0];
  if (!m) throw unauthorized();
  return m as Merchant;
}

const idParams = z.object({ id: z.uuid() });

/** Merchant device API (the "Cobrar" side of the app). Auth: `Authorization: Bearer <merchant API key>`. */
export async function merchantRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/v1/merchant/me", async (req) => {
    const m = await merchantFromRequest(ctx, req);
    return { id: m.id, name: m.name, slug: m.slug };
  });

  // Step 0: create the charge. Returns the single QR that serves both paths.
  app.post("/v1/merchant/charges", async (req, reply) => {
    const m = await merchantFromRequest(ctx, req);
    const body = z
      .object({ amount_cents: z.number().int().positive().max(1_000_000), description: z.string().max(80).optional() })
      .parse(req.body);
    reply.status(201);
    return createCharge(ctx, m, body.amount_cents, body.description, requestOrigin(req, ctx.cfg));
  });

  app.get("/v1/merchant/charges/:id", async (req) => {
    const m = await merchantFromRequest(ctx, req);
    const { id } = idParams.parse(req.params);
    return publicCharge(await getCharge(ctx, id, m.id));
  });

  // Live status for the merchant screen (Server-Sent Events). The app can also just poll GET above.
  app.get("/v1/merchant/charges/:id/events", async (req, reply) => {
    const m = await merchantFromRequest(ctx, req);
    const { id } = idParams.parse(req.params);
    const charge = publicCharge(await getCharge(ctx, id, m.id));
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = (data: object) => reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
    send({ chargeId: id, status: charge.status, paidVia: charge.paid_via });
    const off = ctx.events.subscribe(id, send);
    const ping = setInterval(() => reply.raw.write(": ping\n\n"), 15_000);
    req.raw.on("close", () => {
      off();
      clearInterval(ping);
    });
  });

  // Path B: the client is offline. The merchant scanned the client's signed payment QR.
  app.post("/v1/merchant/charges/:id/redeem", async (req) => {
    const m = await merchantFromRequest(ctx, req);
    const { id } = idParams.parse(req.params);
    const body = z.object({ payment: z.string().min(20).max(4096) }).parse(req.body);
    return redeemWalletPayment(ctx, m.id, id, body.payment);
  });
}
