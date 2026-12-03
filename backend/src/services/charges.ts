import { randomBytes } from "node:crypto";
import type { Ctx } from "../context.js";
import { withTx, type Tx } from "../db.js";
import { decodeJws, p256RawToKey, verifyJws } from "../crypto/jws.js";
import { AppError, conflict, notFound } from "../errors.js";

export type Charge = {
  id: string;
  merchant_id: string;
  amount_cents: number;
  description: string | null;
  nonce: string;
  status: "pending" | "paid" | "expired" | "cancelled";
  paid_via: "codi" | "wallet" | null;
  wallet_id: string | null;
  expires_at: Date;
  paid_at: Date | null;
  created_at: Date;
};

/** Payload of a `puente.req` JWS: what the client app shows before paying. */
export type ChargeRequestClaims = {
  cid: string; // charge id
  mid: string; // merchant id
  mname: string; // merchant display name
  amt: number; // cents
  non: string; // one-time nonce
  exp: number; // unix seconds
  iat: number;
};

/** Payload of a `puente.pay` JWS, signed on the client phone. */
export type WalletPaymentClaims = {
  wid: string;
  cid: string;
  amt: number;
  non: string;
  ctr: number;
  iat: number;
};

const nowS = () => Math.floor(Date.now() / 1000);

export async function createCharge(
  ctx: Ctx,
  merchant: { id: string; name: string },
  amountCents: number,
  description?: string,
  origin = ctx.cfg.PUBLIC_API_URL,
) {
  const nonce = randomBytes(16).toString("base64url");
  const expiresAt = new Date(Date.now() + ctx.cfg.CHARGE_TTL_S * 1000);
  const charge = (
    await ctx.db.query<Charge>(
      `INSERT INTO charges (merchant_id, amount_cents, description, nonce, expires_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [merchant.id, amountCents, description ?? null, nonce, expiresAt],
    )
  ).rows[0]!;

  const claims: ChargeRequestClaims = {
    cid: charge.id,
    mid: merchant.id,
    mname: merchant.name,
    amt: charge.amount_cents,
    non: nonce,
    exp: Math.floor(expiresAt.getTime() / 1000),
    iat: nowS(),
  };
  const request = ctx.issuer.sign("puente.req", claims);
  // One QR for both paths: the path opens the online CoDi page, the #fragment carries the signed
  // request for the app. Browsers never send the fragment to the server.
  const qr = `${origin}/p/${charge.id}#${request}`;
  return { charge: publicCharge(charge), request, qr };
}

export function publicCharge(c: Charge) {
  const expired = c.status === "pending" && c.expires_at.getTime() < Date.now();
  return {
    id: c.id,
    amount_cents: c.amount_cents,
    description: c.description,
    status: expired ? "expired" : c.status,
    paid_via: c.paid_via,
    expires_at: c.expires_at.toISOString(),
    paid_at: c.paid_at?.toISOString() ?? null,
  };
}

export async function getCharge(ctx: Ctx, id: string, merchantId?: string) {
  const c = (
    await ctx.db.query<Charge>(
      `SELECT * FROM charges WHERE id = $1 ${merchantId ? "AND merchant_id = $2" : ""}`,
      merchantId ? [id, merchantId] : [id],
    )
  ).rows[0];
  if (!c) throw notFound("charge");
  return c;
}

async function lockPendingCharge(tx: Tx, id: string, merchantId: string) {
  const c = (await tx.query<Charge>("SELECT * FROM charges WHERE id = $1 AND merchant_id = $2 FOR UPDATE", [id, merchantId]))
    .rows[0];
  if (!c) throw notFound("charge");
  if (c.status !== "pending") throw conflict("errors.charge_not_pending", { status: c.status });
  if (c.expires_at.getTime() < Date.now()) {
    await tx.query("UPDATE charges SET status = 'expired' WHERE id = $1", [id]);
    throw conflict("errors.charge_expired");
  }
  return c;
}

/**
 * Path B (client offline, merchant online): the merchant scanned the client's signed payment.
 * Everything happens in one transaction, so a wallet can never spend the same pesos twice.
 */
export async function redeemWalletPayment(ctx: Ctx, merchantId: string, chargeId: string, paymentJws: string) {
  let wid: string;
  try {
    wid = decodeJws(paymentJws).header.kid;
  } catch {
    throw new AppError("errors.payment_malformed", 400);
  }

  const result = await withTx(ctx.db, async (tx) => {
    const wallet = (await tx.query("SELECT id, public_key, status FROM wallets WHERE id = $1", [wid])).rows[0] as
      | { id: string; public_key: string; status: string }
      | undefined;
    if (!wallet) throw new AppError("errors.wallet_unknown", 400);
    if (wallet.status !== "active") throw new AppError("errors.wallet_revoked", 403);

    let p: WalletPaymentClaims;
    try {
      p = verifyJws<WalletPaymentClaims>(paymentJws, p256RawToKey(wallet.public_key), "puente.pay").payload;
    } catch {
      throw new AppError("errors.payment_bad_signature", 400);
    }
    if (p.wid !== wallet.id || p.cid !== chargeId) throw new AppError("errors.payment_mismatch", 400);

    const charge = await lockPendingCharge(tx, chargeId, merchantId);
    if (p.non !== charge.nonce || p.amt !== charge.amount_cents) throw new AppError("errors.payment_mismatch", 400);

    const bal = (
      await tx.query(
        `UPDATE wallet_balances SET balance_cents = balance_cents - $3, updated_at = now()
         WHERE wallet_id = $1 AND merchant_id = $2 AND balance_cents >= $3
         RETURNING balance_cents`,
        [wallet.id, merchantId, charge.amount_cents],
      )
    ).rows[0] as { balance_cents: number } | undefined;
    if (!bal) throw conflict("errors.insufficient_balance");

    try {
      await tx.query("INSERT INTO wallet_payments (wallet_id, charge_id, counter, jws) VALUES ($1, $2, $3, $4)", [
        wallet.id,
        charge.id,
        p.ctr,
        paymentJws,
      ]);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") throw conflict("errors.counter_reused");
      throw err;
    }
    await tx.query(
      `INSERT INTO ledger_entries (wallet_id, merchant_id, kind, amount_cents, charge_id) VALUES ($1, $2, 'spend', $3, $4)`,
      [wallet.id, merchantId, -charge.amount_cents, charge.id],
    );
    await tx.query(
      `UPDATE charges SET status = 'paid', paid_via = 'wallet', wallet_id = $2, paid_at = now() WHERE id = $1`,
      [charge.id, wallet.id],
    );

    const receipt = ctx.issuer.sign("puente.rcpt", {
      cid: charge.id,
      wid: wallet.id,
      mid: merchantId,
      amt: charge.amount_cents,
      bal: bal.balance_cents,
      ctr: p.ctr,
      iat: nowS(),
    });
    return { receipt, balance_cents: bal.balance_cents };
  });

  ctx.events.publish({ chargeId, status: "paid", paidVia: "wallet" });
  return result;
}

/** Path A (both online): get or create the CoDi payment request for a charge. */
export async function codiForCharge(ctx: Ctx, chargeId: string, phone?: string, origin?: string) {
  const charge = await getCharge(ctx, chargeId);
  const view = publicCharge(charge);
  if (view.status !== "pending") throw conflict("errors.charge_not_pending", { status: view.status });

  const existing = (
    await ctx.db.query("SELECT id, pay_url FROM payment_requests WHERE charge_id = $1 AND status = 'pending' LIMIT 1", [chargeId])
  ).rows[0] as { id: string; pay_url: string } | undefined;
  if (existing && !phone && (!origin || existing.pay_url.startsWith(origin))) return { payment_request_id: existing.id, pay_url: existing.pay_url };

  const merchant = (await ctx.db.query("SELECT name FROM merchants WHERE id = $1", [charge.merchant_id])).rows[0] as { name: string };
  return createPaymentRequest(ctx, {
    merchantId: charge.merchant_id,
    purpose: "charge",
    chargeId,
    amountCents: charge.amount_cents,
    concept: merchant.name,
    phone,
    origin,
  });
}

export async function createPaymentRequest(
  ctx: Ctx,
  i: {
    merchantId: string;
    purpose: "charge" | "topup";
    chargeId?: string;
    walletId?: string;
    amountCents: number;
    concept: string;
    phone?: string;
    origin?: string;
  },
) {
  const id = (await ctx.db.query("SELECT gen_random_uuid() AS id")).rows[0].id as string;
  const pr = await ctx.pey.createPaymentRequest({ amountCents: i.amountCents, concept: i.concept, reference: id, phone: i.phone, origin: i.origin });
  await ctx.db.query(
    `INSERT INTO payment_requests (id, merchant_id, purpose, charge_id, wallet_id, amount_cents, provider_ref, pay_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, i.merchantId, i.purpose, i.chargeId ?? null, i.walletId ?? null, i.amountCents, pr.providerRef, pr.payUrl],
  );
  return { payment_request_id: id, pay_url: pr.payUrl, provider_ref: pr.providerRef };
}

/**
 * Applies a pey event (from the webhook or the sandbox bank page). Idempotent by event id.
 * - topup paid  -> credits the wallet balance at that merchant
 * - charge paid -> marks the charge paid via CoDi; if the wallet already paid it, flags a refund
 */
export async function applyPeyEvent(ctx: Ctx, event: { eventId: string; providerRef: string; status: string }, raw: unknown) {
  const out = await withTx(ctx.db, async (tx) => {
    const fresh = await tx.query("INSERT INTO webhook_events (event_id, payload) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1", [
      event.eventId,
      JSON.stringify(raw ?? {}),
    ]);
    if (fresh.rowCount === 0) return { outcome: "duplicate" as const };

    const pr = (await tx.query("SELECT * FROM payment_requests WHERE provider_ref = $1 FOR UPDATE", [event.providerRef])).rows[0] as
      | { id: string; merchant_id: string; purpose: string; charge_id: string | null; wallet_id: string | null; amount_cents: number; status: string }
      | undefined;
    if (!pr) return { outcome: "unknown_ref" as const };
    if (pr.status !== "pending") return { outcome: "already_settled" as const };

    if (event.status !== "paid") {
      await tx.query("UPDATE payment_requests SET status = $2, settled_at = now() WHERE id = $1", [pr.id, event.status]);
      return { outcome: event.status as "rejected" | "expired" };
    }

    if (pr.purpose === "topup") {
      await tx.query(
        `INSERT INTO wallet_balances (wallet_id, merchant_id, balance_cents) VALUES ($1, $2, $3)
         ON CONFLICT (wallet_id, merchant_id) DO UPDATE SET balance_cents = wallet_balances.balance_cents + EXCLUDED.balance_cents, updated_at = now()`,
        [pr.wallet_id, pr.merchant_id, pr.amount_cents],
      );
      await tx.query(
        `INSERT INTO ledger_entries (wallet_id, merchant_id, kind, amount_cents, payment_request_id) VALUES ($1, $2, 'topup', $3, $4)`,
        [pr.wallet_id, pr.merchant_id, pr.amount_cents, pr.id],
      );
      await tx.query("UPDATE payment_requests SET status = 'paid', settled_at = now() WHERE id = $1", [pr.id]);
      return { outcome: "topup_credited" as const };
    }

    const updated = await tx.query(
      `UPDATE charges SET status = 'paid', paid_via = 'codi', paid_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`,
      [pr.charge_id],
    );
    if (updated.rowCount === 0) {
      // Paid twice (wallet won the race, or the charge expired). Money moved, so it must go back.
      await tx.query("UPDATE payment_requests SET status = 'needs_refund', settled_at = now() WHERE id = $1", [pr.id]);
      return { outcome: "needs_refund" as const };
    }
    await tx.query("UPDATE payment_requests SET status = 'paid', settled_at = now() WHERE id = $1", [pr.id]);
    return { outcome: "charge_paid" as const, chargeId: pr.charge_id! };
  });

  if (out.outcome === "charge_paid") ctx.events.publish({ chargeId: out.chargeId, status: "paid", paidVia: "codi" });
  return out;
}
