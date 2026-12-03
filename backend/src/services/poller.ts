/**
 * Backup confirmation: asks pey about pending CoDi requests, so payments settle even if a webhook
 * is late, lost, or not configured yet. Webhook and poller converge on settlePayment (idempotent).
 */
import type { Ctx } from "../context.js";
import { settlePayment } from "./charges.js";

export async function pollOnce(ctx: Ctx, log: (o: object, msg: string) => void = () => {}) {
  if (ctx.pey.mode !== "live") return 0;
  // Expire what pey can no longer pay (expiration + margin).
  await ctx.db.query(
    `UPDATE payment_requests SET status = 'expired', settled_at = now()
     WHERE status = 'pending' AND created_at < now() - make_interval(secs => $1)`,
    [ctx.cfg.CHARGE_TTL_S + 300],
  );
  const pending = (
    await ctx.db.query(
      `SELECT id, kind, provider_ref FROM payment_requests
       WHERE status = 'pending' AND kind IN ('qr', 'push') ORDER BY created_at DESC LIMIT 20`,
    )
  ).rows as { id: string; kind: "qr" | "push"; provider_ref: string }[];

  let settled = 0;
  for (const pr of pending) {
    try {
      const r = await ctx.pey.lookupPayment(pr.kind, pr.provider_ref);
      if (r.paid && r.transactionId) {
        const out = await settlePayment(ctx, { paymentRequestId: pr.id }, r.transactionId);
        log({ pr: pr.id, outcome: out.outcome }, "pey poll settled");
        settled++;
      }
    } catch (err) {
      log({ pr: pr.id, err: (err as Error).message }, "pey poll failed");
    }
  }
  return settled;
}

export function startPoller(ctx: Ctx, log: (o: object, msg: string) => void) {
  if (ctx.pey.mode !== "live" || ctx.cfg.PEY_POLL_INTERVAL_S <= 0) return () => {};
  let running = false;
  const t = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await pollOnce(ctx, log);
    } finally {
      running = false;
    }
  }, ctx.cfg.PEY_POLL_INTERVAL_S * 1000);
  return () => clearInterval(t);
}
