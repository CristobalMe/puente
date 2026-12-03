/** History for both sides: what each merchant charged and received, and what each customer paid and topped up. */
import type { Ctx } from "../context.js";
import { expireTopups } from "./topups.js";

export type ActivityItem = {
  id: string;
  type: "charge" | "topup" | "payment";
  amount_cents: number;
  status: string;
  via: "codi" | "wallet" | null;
  who: string | null;
  at: string;
};

const LIMIT = 60;
const DAY_START = "date_trunc('day', now() AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'America/Mexico_City'";

function rows(r: { rows: Record<string, unknown>[] }): ActivityItem[] {
  return r.rows.map((x) => ({
    id: x.id as string,
    type: x.type as ActivityItem["type"],
    amount_cents: Number(x.amount_cents),
    status: x.status as string,
    via: (x.via as ActivityItem["via"]) ?? null,
    who: (x.who as string | null) ?? null,
    at: (x.at as Date).toISOString(),
  }));
}

/**
 * Merchant: paid and open charges (expired ones are noise: a charge nobody paid), and every top-up
 * the merchant decided on. `who` is the customer when known (app users; bank-app payers are anonymous).
 */
export async function merchantActivity(ctx: Ctx, merchantId: string) {
  await expireTopups(ctx);
  const items = rows(
    await ctx.db.query(
      `SELECT * FROM (
         SELECT 'charge' AS type, c.id, c.amount_cents, c.status, c.paid_via AS via,
                w.name AS who, COALESCE(c.paid_at, c.created_at) AS at
         FROM charges c
         LEFT JOIN wallets w ON w.id = COALESCE(c.wallet_id,
           (SELECT pr.wallet_id FROM payment_requests pr WHERE pr.charge_id = c.id AND pr.status = 'paid' LIMIT 1))
         WHERE c.merchant_id = $1 AND (c.status = 'paid' OR (c.status = 'pending' AND c.expires_at > now()))
         UNION ALL
         SELECT 'topup', t.id, t.amount_cents, t.status, 'codi', w.name, COALESCE(t.paid_at, t.decided_at, t.created_at)
         FROM topup_requests t JOIN wallets w ON w.id = t.wallet_id
         WHERE t.merchant_id = $1 AND t.status NOT IN ('awaiting_merchant', 'cancelled')
       ) a ORDER BY at DESC LIMIT ${LIMIT}`,
      [merchantId],
    ),
  );
  const today = (
    await ctx.db.query(
      `SELECT
         COALESCE((SELECT SUM(amount_cents) FROM charges WHERE merchant_id = $1 AND status = 'paid' AND paid_at >= ${DAY_START}), 0) AS sales,
         (SELECT COUNT(*) FROM charges WHERE merchant_id = $1 AND status = 'paid' AND paid_at >= ${DAY_START}) AS count,
         COALESCE((SELECT SUM(amount_cents) FROM topup_requests WHERE merchant_id = $1 AND status = 'paid' AND paid_at >= ${DAY_START}), 0) AS topups`,
      [merchantId],
    )
  ).rows[0];
  return {
    today: { sales_cents: Number(today.sales), count: Number(today.count), topups_cents: Number(today.topups) },
    items,
  };
}

/** Customer: charges they paid (with balance, or CoDi from the app) and their top-ups in every state. */
export async function walletActivity(ctx: Ctx, walletId: string) {
  await expireTopups(ctx);
  const items = rows(
    await ctx.db.query(
      `SELECT * FROM (
         SELECT 'payment' AS type, c.id, c.amount_cents, c.status, c.paid_via AS via, m.name AS who, c.paid_at AS at
         FROM charges c JOIN merchants m ON m.id = c.merchant_id
         WHERE c.status = 'paid' AND (c.wallet_id = $1 OR EXISTS (
           SELECT 1 FROM payment_requests pr WHERE pr.charge_id = c.id AND pr.wallet_id = $1 AND pr.status = 'paid'))
         UNION ALL
         SELECT 'topup', t.id, t.amount_cents, t.status, 'codi', m.name, COALESCE(t.paid_at, t.decided_at, t.created_at)
         FROM topup_requests t JOIN merchants m ON m.id = t.merchant_id
         WHERE t.wallet_id = $1 AND t.status <> 'cancelled'
       ) a ORDER BY at DESC LIMIT ${LIMIT}`,
      [walletId],
    ),
  );
  return { items };
}
