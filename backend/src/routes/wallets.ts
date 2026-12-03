import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { requestOrigin } from "../origin.js";
import { authenticateWallet, createTopup, registerWallet, walletBalances } from "../services/wallets.js";

const phone = z.string().regex(/^\+?\d{10,13}$/).optional();

/** Client wallet API. Every call except registration carries `X-Wallet-Auth` signed by the phone key. */
export async function walletRoutes(app: FastifyInstance, ctx: Ctx) {
  app.post("/v1/wallets", async (req, reply) => {
    const body = z.object({ public_key: z.string().min(80).max(100), phone }).parse(req.body);
    reply.status(201);
    return registerWallet(ctx, body.public_key, body.phone);
  });

  app.get("/v1/wallets/me/balances", async (req) => {
    const wid = await authenticateWallet(ctx, req.headers["x-wallet-auth"] as string | undefined);
    return { wallet_id: wid, balances: await walletBalances(ctx, wid) };
  });

  // Top-up = CoDi charge whose webhook credits balance at that merchant (closed loop).
  app.post("/v1/wallets/me/topups", async (req, reply) => {
    const wid = await authenticateWallet(ctx, req.headers["x-wallet-auth"] as string | undefined);
    const body = z
      .object({ merchant_slug: z.string().min(1), amount_cents: z.number().int().min(1000).max(200_000), phone })
      .parse(req.body);
    reply.status(201);
    return createTopup(ctx, wid, body.merchant_slug, body.amount_cents, body.phone, requestOrigin(req, ctx.cfg));
  });

  // Public directory so the app can pick where to top up (demo convenience).
  app.get("/v1/merchants", async () => ({
    merchants: (await ctx.db.query("SELECT id, name, slug FROM merchants ORDER BY name")).rows,
  }));
}
