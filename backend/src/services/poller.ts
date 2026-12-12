/**
 * Backup confirmation: asks pey about pending CoDi requests, so payments settle even if a webhook
 * is late, lost, or not configured yet. Webhook and poller converge on settlePayment (idempotent).
 *
 * En AWS no es un `setInterval`: una regla de EventBridge invoca la Lambda cada minuto con
 * `{"source":"puente.poller"}` (ver src/lambda.ts e infra/). En local sigue siendo un intervalo.
 */
import type { Ctx } from "../context.js";
import { GSI, K } from "../ddb.js";
import { settlePayment } from "./charges.js";

type Pending = { id: string; kind: "qr" | "push"; provider_ref: string; created_at: string };

export async function pollOnce(ctx: Ctx, log: (o: object, msg: string) => void = () => {}) {
  if (ctx.pey.mode !== "live") return 0;
  const cutoff = GSI.sort(new Date(Date.now() - (ctx.cfg.CHARGE_TTL_S + 300) * 1000).toISOString());

  // Lo que pey ya no puede cobrar sale del índice de pendientes (expiration + margen).
  const stale = await ctx.db.query<Pending>({ index: "GSI1", pk: GSI.pendingRequests, sk: { op: "<", value: cutoff }, limit: 50 });
  for (const pr of stale) {
    await ctx.db.update(
      K.paymentRequest(pr.id),
      "SET #s = :expired, settled_at = :at REMOVE GSI1PK, GSI1SK",
      { ":expired": "expired", ":at": new Date().toISOString(), ":pending": "pending" },
      { names: { "#s": "status" }, condition: "#s = :pending" },
    );
  }

  const pending = await ctx.db.query<Pending>({ index: "GSI1", pk: GSI.pendingRequests, sk: { op: ">=", value: cutoff }, limit: 20 });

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

/** Solo para `npm run dev` / docker compose: en AWS el reloj lo pone EventBridge. */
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
