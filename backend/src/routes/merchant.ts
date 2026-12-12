import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { requestOrigin } from "../origin.js";
import { clearSessionCookie, setSessionCookie, wantsCookie } from "../session-cookie.js";
import { codiQrForCharge, createCharge, getCharge, publicCharge, redeemWalletPayment } from "../services/charges.js";
import { merchantActivity } from "../services/activity.js";
import { acceptTopup, merchantTopupInbox, rejectTopup } from "../services/topups.js";
import { login, logout, merchantFromRequest, publicMerchant, refreshBankStatus, signup } from "../services/merchants.js";

const idParams = z.object({ id: z.uuid() });
const phone = z.string().transform((s) => s.replace(/\D/g, "")).pipe(z.string().regex(/^(52)?\d{10}$/));
const pin = z.string().regex(/^\d{4,6}$/);

/** Merchant side of the app. Auth: phone + PIN -> session token (`Authorization: Bearer <token>`). */
export async function merchantRoutes(app: FastifyInstance, ctx: Ctx) {
  /** Browsers ask for a cookie session (`X-Puente-Session: cookie`) and never receive the token in the body. */
  function withSession<T extends { token: string }>(req: FastifyRequest, reply: FastifyReply, out: T) {
    if (!wantsCookie(req)) return out;
    setSessionCookie(ctx.cfg, req, reply, out.token);
    const { token: _hidden, ...rest } = out;
    return rest;
  }

  app.post("/v1/merchants/signup", async (req, reply) => {
    const body = z
      .object({
        business_name: z.string().trim().min(2).max(80),
        phone,
        pin,
        owner_name: z.string().trim().min(3).max(120),
        clabe: z.string().transform((s) => s.replace(/\D/g, "")).pipe(z.string().length(18)),
        entity: z.enum(["PERSON", "BUSINESS"]),
        tax_id: z
          .string()
          .trim()
          .transform((s) => s.toUpperCase())
          .pipe(z.string().regex(/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/))
          .optional()
          .or(z.literal("").transform(() => undefined)),
      })
      .parse(req.body);
    reply.status(201);
    return withSession(req, reply, await signup(ctx, body));
  });

  app.post("/v1/merchants/login", async (req, reply) => {
    const body = z.object({ phone, pin }).parse(req.body);
    return withSession(req, reply, await login(ctx, body.phone, body.pin));
  });

  app.post("/v1/merchant/logout", async (req, reply) => {
    await logout(ctx, req);
    clearSessionCookie(ctx.cfg, req, reply);
    return { ok: true };
  });

  app.get("/v1/merchant/me", async (req) => {
    const m = await refreshBankStatus(ctx, await merchantFromRequest(ctx, req));
    return publicMerchant(m);
  });

  // Step 0: create the charge. Returns the Puente QR (works with or without the customer's data).
  app.post("/v1/merchant/charges", async (req, reply) => {
    const m = await refreshBankStatus(ctx, await merchantFromRequest(ctx, req));
    const body = z
      .object({ amount_cents: z.number().int().positive().max(1_000_000_00), description: z.string().max(40).optional() })
      .parse(req.body);
    reply.status(201);
    return createCharge(ctx, m, body.amount_cents, body.description, requestOrigin(req, ctx.cfg));
  });

  app.get("/v1/merchant/charges/:id", async (req) => {
    const m = await merchantFromRequest(ctx, req);
    const { id } = idParams.parse(req.params);
    return publicCharge(await getCharge(ctx, id, m.id));
  });

  // Real CoDi QR from pey for this charge: the customer scans it from their bank app.
  app.post("/v1/merchant/charges/:id/codi-qr", async (req) => {
    const m = await merchantFromRequest(ctx, req);
    const { id } = idParams.parse(req.params);
    return codiQrForCharge(ctx, m.id, id, requestOrigin(req, ctx.cfg));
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

  // History: paid/open charges and decided top-ups, plus today's totals.
  app.get("/v1/merchant/activity", async (req) => {
    const m = await merchantFromRequest(ctx, req);
    return merchantActivity(ctx, m.id);
  });

  // Top-up requests waiting for this merchant's OK.
  app.get("/v1/merchant/topups", async (req) => {
    const m = await merchantFromRequest(ctx, req);
    return { requests: await merchantTopupInbox(ctx, m.id) };
  });

  app.post("/v1/merchant/topups/:id/accept", async (req) => {
    const m = await refreshBankStatus(ctx, await merchantFromRequest(ctx, req));
    const { id } = idParams.parse(req.params);
    return acceptTopup(ctx, m.id, id, requestOrigin(req, ctx.cfg));
  });

  app.post("/v1/merchant/topups/:id/reject", async (req) => {
    const m = await merchantFromRequest(ctx, req);
    const { id } = idParams.parse(req.params);
    return rejectTopup(ctx, m.id, id);
  });
}
