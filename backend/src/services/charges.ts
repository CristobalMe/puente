import { randomBytes } from "node:crypto";
import type { Ctx } from "../context.js";
import { withTx, type Tx } from "../db.js";
import { decodeJws, p256RawToKey, verifyJws } from "../crypto/jws.js";
import { AppError, conflict, notFound } from "../errors.js";
import { PeyError } from "../pey/types.js";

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
};

/** Payload of a `puente.pay` JWS, signed on the client phone. */
export type WalletPaymentClaims = {
  wid?: string; // optional: the wallet id already travels in the JWS header (kid)
  cid: string;
  amt: number;
  non: string;
  ctr: number;
  iat?: number;
};

const nowS = () => Math.floor(Date.now() / 1000);

export async function createCharge(
  ctx: Ctx,
  merchant: { id: string; name: string; bank_status?: string },
  amountCents: number,
  description?: string,
  origin = ctx.cfg.PUBLIC_API_URL,
) {
  if (merchant.bank_status && merchant.bank_status !== "ACTIVE") throw conflict("errors.bank_not_active", { status: merchant.bank_status });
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
    if ((p.wid !== undefined && p.wid !== wallet.id) || p.cid !== chargeId) throw new AppError("errors.payment_mismatch", 400);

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

type PayRequestRow = {
  id: string;
  merchant_id: string;
  purpose: "charge" | "topup";
  kind: "qr" | "push";
  charge_id: string | null;
  wallet_id: string | null;
  amount_cents: number;
  provider_ref: string;
  status: string;
  created_at: Date;
};

async function chargeMerchant(ctx: Ctx, merchantId: string) {
  const m = (await ctx.db.query("SELECT name, bank_account_id, bank_status FROM merchants WHERE id = $1", [merchantId])).rows[0] as {
    name: string;
    bank_account_id: string | null;
    bank_status: string;
  };
  if (m.bank_status !== "ACTIVE") throw conflict("errors.bank_not_active", { status: m.bank_status });
  return m;
}

/**
 * Creates a CoDi request in pey and records it. `bankAccountId` routes the money straight to the
 * merchant's CLABE (pey: "the bank account that will receive the payment").
 */
export async function createCodi(
  ctx: Ctx,
  i: {
    kind: "qr" | "push";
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
  const m = await chargeMerchant(ctx, i.merchantId);
  const id = (await ctx.db.query("SELECT gen_random_uuid() AS id")).rows[0].id as string;
  const base = {
    amountCents: i.amountCents,
    concept: i.concept || m.name,
    expirationS: ctx.cfg.CHARGE_TTL_S,
    bankAccountId: m.bank_account_id ?? undefined,
    reference: id,
    origin: i.origin,
  };
  let providerRef: string;
  let qrString: string | null = null;
  let sandboxUrl: string | undefined;
  try {
    if (i.kind === "qr") {
      ({ providerRef, qrString } = await ctx.pey.createQr(base));
    } else {
      ({ providerRef, sandboxUrl } = await ctx.pey.createPush({ ...base, phone: i.phone! }));
    }
  } catch (err) {
    if (err instanceof PeyError) {
      // Reason only (pey's type and message); never the phone number, CLABE or amount.
      ctx.log.warn({ peyStatus: err.status, peyType: err.type, peyMessage: err.message.slice(0, 200), kind: i.kind }, "pey rejected request");
      // pey says "El teléfono no está registrado en Banxico": the payer has no CoDi on that number.
      // That is the customer's to fix in their bank app, so it gets its own code and message.
      if (err.status === 400 && /no est[aá] registrado en banxico/i.test(err.message)) throw new AppError("errors.codi_not_registered", 400);
      if (err.status === 400) throw new AppError("errors.pey_rejected", 400, { detail: err.message });
      if (err.status === 429) throw new AppError("errors.pey_busy", 429);
      throw new AppError("errors.pey_unavailable", 502, { detail: err.message });
    }
    throw err;
  }
  await ctx.db.query(
    `INSERT INTO payment_requests (id, merchant_id, purpose, kind, charge_id, wallet_id, amount_cents, provider_ref, qr_string, pay_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [id, i.merchantId, i.purpose, i.kind, i.chargeId ?? null, i.walletId ?? null, i.amountCents, providerRef, qrString, sandboxUrl ?? null],
  );
  return { payment_request_id: id, qr_string: qrString, sandbox_url: sandboxUrl ?? null };
}

async function pendingCharge(ctx: Ctx, chargeId: string, merchantId?: string) {
  const charge = await getCharge(ctx, chargeId, merchantId);
  const view = publicCharge(charge);
  if (view.status !== "pending") throw conflict("errors.charge_not_pending", { status: view.status });
  return charge;
}

/** Real CoDi QR for a charge (scanned from the customer's bank app). Reused while it is pending. */
export async function codiQrForCharge(ctx: Ctx, merchantId: string, chargeId: string, origin?: string) {
  const charge = await pendingCharge(ctx, chargeId, merchantId);
  const existing = (
    await ctx.db.query("SELECT id, qr_string FROM payment_requests WHERE charge_id = $1 AND kind = 'qr' AND status = 'pending' LIMIT 1", [chargeId])
  ).rows[0] as { id: string; qr_string: string } | undefined;
  if (existing && (!origin || ctx.pey.mode === "live" || existing.qr_string.startsWith(origin))) {
    return { payment_request_id: existing.id, qr_string: existing.qr_string };
  }
  const out = await createCodi(ctx, {
    kind: "qr",
    merchantId: charge.merchant_id,
    purpose: "charge",
    chargeId,
    amountCents: charge.amount_cents,
    concept: charge.description ?? "",
    origin,
  });
  return { payment_request_id: out.payment_request_id, qr_string: out.qr_string! };
}

/** CoDi push to the customer's phone for a charge (pay page or the app, when the customer has data). */
export async function pushForCharge(ctx: Ctx, chargeId: string, phone: string, origin?: string, walletId?: string) {
  const charge = await pendingCharge(ctx, chargeId);
  return createCodi(ctx, {
    kind: "push",
    merchantId: charge.merchant_id,
    purpose: "charge",
    chargeId,
    walletId,
    amountCents: charge.amount_cents,
    concept: charge.description ?? "",
    phone,
    origin,
  });
}

/**
 * Marks a CoDi request paid. Called by the webhook, the poller and the sandbox bank; idempotent
 * (a payment_request settles once, and a pey transactionId is accepted once).
 * - topup  -> credits the wallet balance at that merchant
 * - charge -> marks the charge paid via CoDi; if the wallet already paid it, flags a refund
 */
export async function settlePayment(
  ctx: Ctx,
  ref: { paymentRequestId?: string; providerRef?: string },
  transactionId: string,
  amountCents?: number,
) {
  const out = await withTx(ctx.db, async (tx) => {
    const pr = (
      await tx.query<PayRequestRow>(
        `SELECT * FROM payment_requests WHERE ${ref.paymentRequestId ? "id = $1" : "provider_ref = $1"} FOR UPDATE`,
        [ref.paymentRequestId ?? ref.providerRef],
      )
    ).rows[0];
    if (!pr) return { outcome: "unknown_ref" as const };
    if (pr.status !== "pending") return { outcome: "already_settled" as const };
    if (amountCents !== undefined && amountCents !== pr.amount_cents) {
      await tx.query("UPDATE payment_requests SET status = 'needs_refund', transaction_id = $2, settled_at = now() WHERE id = $1", [pr.id, transactionId]);
      return { outcome: "amount_mismatch" as const };
    }
    const dupe = await tx.query("SELECT 1 FROM payment_requests WHERE transaction_id = $1", [transactionId]);
    if (dupe.rowCount) return { outcome: "duplicate" as const };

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
      await tx.query("UPDATE payment_requests SET status = 'paid', transaction_id = $2, settled_at = now() WHERE id = $1", [pr.id, transactionId]);
      await tx.query("UPDATE topup_requests SET status = 'paid', paid_at = now() WHERE payment_request_id = $1", [pr.id]);
      return { outcome: "topup_credited" as const };
    }

    const updated = await tx.query(
      `UPDATE charges SET status = 'paid', paid_via = 'codi', paid_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`,
      [pr.charge_id],
    );
    if (updated.rowCount === 0) {
      // Paid twice (wallet won the race, or the charge was cancelled). Money moved, so it must go back.
      await tx.query("UPDATE payment_requests SET status = 'needs_refund', transaction_id = $2, settled_at = now() WHERE id = $1", [pr.id, transactionId]);
      return { outcome: "needs_refund" as const };
    }
    // Other open CoDi requests for this charge (e.g. the QR when the push won) can no longer be paid by us.
    await tx.query("UPDATE payment_requests SET status = 'paid', transaction_id = $2, settled_at = now() WHERE id = $1", [pr.id, transactionId]);
    return { outcome: "charge_paid" as const, chargeId: pr.charge_id! };
  });

  if (out.outcome === "charge_paid") ctx.events.publish({ chargeId: out.chargeId, status: "paid", paidVia: "codi" });
  return out;
}
