/**
 * Top-ups need the merchant's OK. The customer asks ("$200 at Tienda X"), the merchant accepts or
 * rejects from their app, and only on accept does the CoDi push go to the customer's phone. Money
 * lands in the merchant's CLABE, so the merchant always knows (and agrees to) the balance it owes.
 */
import type { Ctx } from "../context.js";
import { AppError, conflict, notFound } from "../errors.js";
import { createCodi } from "./charges.js";
import { walletPhone } from "./wallets.js";

export type TopupStatus = "awaiting_merchant" | "approved" | "rejected" | "cancelled" | "paid" | "expired";

type TopupRow = {
  id: string;
  wallet_id: string;
  merchant_id: string;
  amount_cents: number;
  status: TopupStatus;
  payment_request_id: string | null;
  created_at: Date;
  decided_at: Date | null;
  paid_at: Date | null;
};

const maskPhone = (p: string | null) => (p ? `··· ${p.slice(-4)}` : null);

/** Requests nobody answered, and accepted ones whose CoDi push can no longer be paid, expire. */
export async function expireTopups(ctx: Ctx) {
  await ctx.db.query(
    `UPDATE topup_requests SET status = 'expired', decided_at = COALESCE(decided_at, now())
     WHERE status = 'awaiting_merchant' AND created_at < now() - make_interval(secs => $1)`,
    [ctx.cfg.TOPUP_APPROVAL_TTL_S],
  );
  await ctx.db.query(
    `UPDATE topup_requests t SET status = 'expired'
     FROM payment_requests pr
     WHERE t.payment_request_id = pr.id AND t.status = 'approved'
       AND (pr.status IN ('expired', 'rejected') OR pr.created_at < now() - make_interval(secs => $1))`,
    [ctx.cfg.CHARGE_TTL_S + 300],
  );
}

export async function requestTopup(ctx: Ctx, walletId: string, merchantSlug: string, amountCents: number) {
  const m = (await ctx.db.query("SELECT id, name, bank_status FROM merchants WHERE slug = $1", [merchantSlug])).rows[0] as
    | { id: string; name: string; bank_status: string }
    | undefined;
  if (!m) throw notFound("merchant");
  if (m.bank_status !== "ACTIVE") throw conflict("errors.bank_not_active");
  const phone = await walletPhone(ctx, walletId);
  if (!phone) throw new AppError("errors.phone_required", 422);
  // One open request per customer and merchant: a new one replaces the old.
  await ctx.db.query(
    `UPDATE topup_requests SET status = 'cancelled', decided_at = now()
     WHERE wallet_id = $1 AND merchant_id = $2 AND status = 'awaiting_merchant'`,
    [walletId, m.id],
  );
  const t = (
    await ctx.db.query<TopupRow>(
      "INSERT INTO topup_requests (wallet_id, merchant_id, amount_cents) VALUES ($1, $2, $3) RETURNING *",
      [walletId, m.id, amountCents],
    )
  ).rows[0]!;
  return { id: t.id, status: t.status, amount_cents: t.amount_cents, merchant_name: m.name, sandbox_url: null };
}

/** What the customer's screen polls while it waits for the merchant and then the bank. */
export async function walletTopup(ctx: Ctx, walletId: string, id: string) {
  await expireTopups(ctx);
  const t = (
    await ctx.db.query(
      `SELECT t.id, t.status, t.amount_cents, m.name AS merchant_name, pr.pay_url AS sandbox_url
       FROM topup_requests t JOIN merchants m ON m.id = t.merchant_id
       LEFT JOIN payment_requests pr ON pr.id = t.payment_request_id
       WHERE t.id = $1 AND t.wallet_id = $2`,
      [id, walletId],
    )
  ).rows[0];
  if (!t) throw notFound("topup");
  return t as { id: string; status: TopupStatus; amount_cents: number; merchant_name: string; sandbox_url: string | null };
}

export async function cancelTopup(ctx: Ctx, walletId: string, id: string) {
  const r = await ctx.db.query(
    `UPDATE topup_requests SET status = 'cancelled', decided_at = now()
     WHERE id = $1 AND wallet_id = $2 AND status = 'awaiting_merchant'`,
    [id, walletId],
  );
  if (!r.rowCount) throw conflict("errors.topup_not_pending");
}

/** The merchant's inbox: requests waiting for an answer, oldest first. */
export async function merchantTopupInbox(ctx: Ctx, merchantId: string) {
  await expireTopups(ctx);
  const rows = (
    await ctx.db.query(
      `SELECT t.id, t.amount_cents, t.created_at, w.name, w.phone
       FROM topup_requests t JOIN wallets w ON w.id = t.wallet_id
       WHERE t.merchant_id = $1 AND t.status = 'awaiting_merchant'
       ORDER BY t.created_at`,
      [merchantId],
    )
  ).rows as { id: string; amount_cents: number; created_at: Date; name: string | null; phone: string | null }[];
  return rows.map((r) => ({
    id: r.id,
    amount_cents: Number(r.amount_cents),
    customer: r.name,
    phone: maskPhone(r.phone),
    created_at: r.created_at.toISOString(),
  }));
}

async function claim(ctx: Ctx, merchantId: string, id: string, to: "approved" | "rejected") {
  await expireTopups(ctx);
  const t = (
    await ctx.db.query<TopupRow>(
      `UPDATE topup_requests SET status = $3, decided_at = now()
       WHERE id = $1 AND merchant_id = $2 AND status = 'awaiting_merchant' RETURNING *`,
      [id, merchantId, to],
    )
  ).rows[0];
  if (t) return t;
  const exists = await ctx.db.query("SELECT status FROM topup_requests WHERE id = $1 AND merchant_id = $2", [id, merchantId]);
  if (!exists.rowCount) throw notFound("topup");
  throw conflict("errors.topup_not_pending", { status: exists.rows[0].status });
}

/** Accept: only now does the CoDi push go to the customer's phone, paid into this merchant's CLABE. */
export async function acceptTopup(ctx: Ctx, merchantId: string, id: string, origin?: string) {
  const t = await claim(ctx, merchantId, id, "approved");
  const merchant = (await ctx.db.query("SELECT name FROM merchants WHERE id = $1", [merchantId])).rows[0] as { name: string };
  try {
    const phone = await walletPhone(ctx, t.wallet_id);
    if (!phone) throw new AppError("errors.phone_required", 422);
    const out = await createCodi(ctx, {
      kind: "push",
      merchantId,
      purpose: "topup",
      walletId: t.wallet_id,
      amountCents: Number(t.amount_cents),
      concept: `Saldo ${merchant.name}`,
      phone,
      origin,
    });
    await ctx.db.query("UPDATE topup_requests SET payment_request_id = $2 WHERE id = $1", [id, out.payment_request_id]);
    return { id, status: "approved" as const };
  } catch (err) {
    // pey said no: put the request back so the merchant can retry or reject it.
    await ctx.db.query("UPDATE topup_requests SET status = 'awaiting_merchant', decided_at = NULL WHERE id = $1", [id]);
    throw err;
  }
}

export async function rejectTopup(ctx: Ctx, merchantId: string, id: string) {
  await claim(ctx, merchantId, id, "rejected");
  return { id, status: "rejected" as const };
}
