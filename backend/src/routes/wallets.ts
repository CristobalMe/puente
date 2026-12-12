import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { requestOrigin } from "../origin.js";
import { pushForCharge } from "../services/charges.js";
import { walletActivity } from "../services/activity.js";
import { cancelTopup, requestTopup, walletTopup } from "../services/topups.js";
import { authenticateWallet, registerWallet, updateWalletPhone, walletBalances, walletPhone } from "../services/wallets.js";

const phone = z.string().transform((s) => s.replace(/\D/g, "")).pipe(z.string().regex(/^(52)?\d{10}$/));

/** Client wallet API. Every call except registration carries `X-Wallet-Auth` signed by the phone key. */
export async function walletRoutes(app: FastifyInstance, ctx: Ctx) {
  const auth = (h: unknown) => authenticateWallet(ctx, h as string | undefined);

  app.post("/v1/wallets", async (req, reply) => {
    const body = z
      .object({ public_key: z.string().min(80).max(100), phone: phone.optional(), name: z.string().trim().max(80).optional() })
      .parse(req.body);
    reply.status(201);
    return registerWallet(ctx, body.public_key, body.phone, body.name);
  });

  app.get("/v1/wallets/me", async (req) => {
    const wid = await auth(req.headers["x-wallet-auth"]);
    return { wallet_id: wid, phone: await walletPhone(ctx, wid), balances: await walletBalances(ctx, wid) };
  });

  app.get("/v1/wallets/me/balances", async (req) => {
    const wid = await auth(req.headers["x-wallet-auth"]);
    return { wallet_id: wid, balances: await walletBalances(ctx, wid) };
  });

  app.post("/v1/wallets/me/phone", async (req) => {
    const wid = await auth(req.headers["x-wallet-auth"]);
    const body = z.object({ phone }).parse(req.body);
    await updateWalletPhone(ctx, wid, body.phone);
    return { ok: true };
  });

  // Top-up request: waits for the merchant to accept; only then the CoDi push goes to the customer's phone.
  app.post("/v1/wallets/me/topups", async (req, reply) => {
    const wid = await auth(req.headers["x-wallet-auth"]);
    const body = z.object({ merchant_slug: z.string().min(1), amount_cents: z.number().int().min(100).max(200_000) }).parse(req.body);
    reply.status(201);
    return requestTopup(ctx, wid, body.merchant_slug, body.amount_cents);
  });

  app.get("/v1/wallets/me/topups/:id", async (req) => {
    const wid = await auth(req.headers["x-wallet-auth"]);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    return walletTopup(ctx, wid, id);
  });

  app.post("/v1/wallets/me/topups/:id/cancel", async (req) => {
    const wid = await auth(req.headers["x-wallet-auth"]);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    await cancelTopup(ctx, wid, id);
    return { ok: true };
  });

  app.get("/v1/wallets/me/activity", async (req) => {
    const wid = await auth(req.headers["x-wallet-auth"]);
    return walletActivity(ctx, wid);
  });

  // Customer with data paying a scanned charge from the app: CoDi push to their own phone.
  app.post("/v1/wallets/me/charges/:id/push", async (req, reply) => {
    const wid = await auth(req.headers["x-wallet-auth"]);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const to = await walletPhone(ctx, wid);
    if (!to) return reply.status(422).send({ error: { code: "errors.phone_required", params: {} } });
    reply.status(201);
    return pushForCharge(ctx, id, to, requestOrigin(req, ctx.cfg), wid);
  });

  // Where can I top up? Only merchants that can receive CoDi. GSI1 ya los trae ordenados por nombre.
  app.get("/v1/merchants", async () => {
    const rows = await ctx.db.query<{ id: string; name: string; slug: string }>({
      index: "GSI1",
      pk: "MERCHANTS",
      filter: "bank_status = :active",
      values: { ":active": "ACTIVE" },
      asc: true,
    });
    return { merchants: rows.map((m) => ({ id: m.id, name: m.name, slug: m.slug })) };
  });
}
