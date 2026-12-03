import type { Ctx } from "../context.js";
import { decodeJws, p256RawToKey, verifyJws } from "../crypto/jws.js";
import { AppError, notFound, unauthorized } from "../errors.js";
import { createPaymentRequest } from "./charges.js";

export async function registerWallet(ctx: Ctx, publicKey: string, phone?: string) {
  try {
    p256RawToKey(publicKey);
  } catch {
    throw new AppError("errors.wallet_bad_key", 400);
  }
  // TODO(prod): require Android Key Attestation / iOS App Attest before trusting the key.
  const row = (
    await ctx.db.query(
      `INSERT INTO wallets (public_key, phone) VALUES ($1, $2)
       ON CONFLICT (public_key) DO UPDATE SET phone = COALESCE(EXCLUDED.phone, wallets.phone)
       RETURNING id, status`,
      [publicKey, phone ?? null],
    )
  ).rows[0] as { id: string; status: string };
  return row;
}

/**
 * `X-Wallet-Auth: <JWS typ=puente.auth, kid=wallet id, payload {wid, iat}>` signed by the phone key.
 * Proves possession of the key without passwords. Short window; replay inside it is tolerated for the MVP.
 */
export async function authenticateWallet(ctx: Ctx, header: string | undefined) {
  if (!header) throw unauthorized("errors.wallet_auth_missing");
  let wid: string;
  try {
    wid = decodeJws(header).header.kid;
  } catch {
    throw unauthorized("errors.wallet_auth_invalid");
  }
  const wallet = (await ctx.db.query("SELECT id, public_key, status FROM wallets WHERE id = $1", [wid])).rows[0] as
    | { id: string; public_key: string; status: string }
    | undefined;
  if (!wallet || wallet.status !== "active") throw unauthorized("errors.wallet_auth_invalid");
  try {
    const { payload } = verifyJws<{ wid: string; iat: number }>(header, p256RawToKey(wallet.public_key), "puente.auth");
    const age = Math.abs(Date.now() / 1000 - payload.iat);
    if (payload.wid !== wallet.id || age > ctx.cfg.WALLET_AUTH_MAX_AGE_S) throw new Error("stale");
  } catch {
    throw unauthorized("errors.wallet_auth_invalid");
  }
  return wallet.id;
}

export async function walletBalances(ctx: Ctx, walletId: string) {
  return (
    await ctx.db.query(
      `SELECT m.id AS merchant_id, m.name AS merchant_name, m.slug AS merchant_slug, b.balance_cents
       FROM wallet_balances b JOIN merchants m ON m.id = b.merchant_id
       WHERE b.wallet_id = $1 ORDER BY m.name`,
      [walletId],
    )
  ).rows;
}

export async function createTopup(ctx: Ctx, walletId: string, merchantSlug: string, amountCents: number, phone?: string, origin?: string) {
  const merchant = (await ctx.db.query("SELECT id, name FROM merchants WHERE slug = $1", [merchantSlug])).rows[0] as
    | { id: string; name: string }
    | undefined;
  if (!merchant) throw notFound("merchant");
  return createPaymentRequest(ctx, {
    merchantId: merchant.id,
    purpose: "topup",
    walletId,
    amountCents,
    concept: `Saldo ${merchant.name}`,
    phone,
    origin,
  });
}
