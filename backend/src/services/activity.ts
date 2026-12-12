/** History for both sides: what each merchant charged and received, and what each customer paid and topped up. */
import type { Ctx } from "../context.js";
import { GSI, K } from "../ddb.js";
import type { Charge } from "./charges.js";
import { topupStatus, type Topup } from "./topups.js";
import { getWallet } from "./wallets.js";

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

/**
 * Medianoche en America/Mexico_City, en ISO. Se calcula con la hora local real (no con un offset
 * fijo) para que siga bien aunque México vuelva a cambiar de horario.
 */
export function mexicoCityDayStart(now = new Date()): string {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  const localMs = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  const offsetMs = localMs - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(+p.year!, +p.month! - 1, +p.day!) - offsetMs).toISOString();
}

const byNewest = (a: ActivityItem, b: ActivityItem) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

/**
 * Merchant: paid and open charges (expired ones are noise: a charge nobody paid), and every top-up
 * the merchant decided on. `who` is the customer when known (app users; bank-app payers are anonymous).
 */
export async function merchantActivity(ctx: Ctx, merchantId: string) {
  const now = new Date();
  const dayStart = mexicoCityDayStart(now);
  const nowIso = now.toISOString();

  const [charges, topups] = await Promise.all([
    ctx.db.query<Charge>({
      index: "GSI1",
      pk: GSI.merchantCharges(merchantId),
      filter: "#s = :paid OR (#s = :pending AND expires_at > :now)",
      names: { "#s": "status" },
      values: { ":paid": "paid", ":pending": "pending", ":now": nowIso },
      limit: LIMIT,
    }),
    ctx.db.query<Topup>({
      index: "GSI1",
      pk: GSI.merchantTopups(merchantId),
      filter: "NOT (#s IN (:awaiting, :cancelled))",
      names: { "#s": "status" },
      values: { ":awaiting": "awaiting_merchant", ":cancelled": "cancelled" },
      limit: LIMIT,
    }),
  ]);

  const names = new Map<string, string | null>();
  for (const c of charges) if (c.wallet_id && !names.has(c.wallet_id)) names.set(c.wallet_id, (await getWallet(ctx, c.wallet_id))?.name ?? null);
  for (const t of topups) if (!names.has(t.wallet_id)) names.set(t.wallet_id, (await getWallet(ctx, t.wallet_id))?.name ?? null);

  const items: ActivityItem[] = [
    ...charges.map((c) => ({
      id: c.id,
      type: "charge" as const,
      amount_cents: Number(c.amount_cents),
      status: c.status,
      via: c.paid_via,
      who: c.wallet_id ? (names.get(c.wallet_id) ?? null) : null,
      at: c.paid_at ?? c.created_at,
    })),
    ...topups.map((t) => ({
      id: t.id,
      type: "topup" as const,
      amount_cents: Number(t.amount_cents),
      status: topupStatus(ctx, t),
      via: "codi" as const,
      who: names.get(t.wallet_id) ?? null,
      at: t.paid_at ?? t.decided_at ?? t.created_at,
    })),
  ]
    .sort(byNewest)
    .slice(0, LIMIT);

  // Totales de hoy: se consulta desde un día antes de la medianoche local, porque un cobro creado
  // ayer y pagado hoy cuenta para hoy (vive 10 minutos, así que un día de margen sobra).
  const since = GSI.sort(new Date(Date.parse(dayStart) - 86_400_000).toISOString());
  const [paidToday, topupsToday] = await Promise.all([
    ctx.db.query<Charge>({
      index: "GSI1",
      pk: GSI.merchantCharges(merchantId),
      sk: { op: ">=", value: since },
      filter: "#s = :paid AND paid_at >= :dayStart",
      names: { "#s": "status" },
      values: { ":paid": "paid", ":dayStart": dayStart },
    }),
    ctx.db.query<Topup>({
      index: "GSI1",
      pk: GSI.merchantTopups(merchantId),
      sk: { op: ">=", value: since },
      filter: "#s = :paid AND paid_at >= :dayStart",
      names: { "#s": "status" },
      values: { ":paid": "paid", ":dayStart": dayStart },
    }),
  ]);

  return {
    today: {
      sales_cents: paidToday.reduce((n, c) => n + Number(c.amount_cents), 0),
      count: paidToday.length,
      topups_cents: topupsToday.reduce((n, t) => n + Number(t.amount_cents), 0),
    },
    items,
  };
}

/** Customer: charges they paid (with balance, or CoDi from the app) and their top-ups in every state. */
export async function walletActivity(ctx: Ctx, walletId: string) {
  // El índice WCHARGE# es ralo: solo los cobros que este monedero pagó llevan esas claves.
  const [charges, topups] = await Promise.all([
    ctx.db.query<Charge>({ index: "GSI2", pk: GSI.walletCharges(walletId), limit: LIMIT }),
    ctx.db.query<Topup>({
      index: "GSI2",
      pk: GSI.walletTopups(walletId),
      filter: "#s <> :cancelled",
      names: { "#s": "status" },
      values: { ":cancelled": "cancelled" },
      limit: LIMIT,
    }),
  ]);

  const names = new Map<string, string>();
  for (const id of new Set([...charges.map((c) => c.merchant_id), ...topups.map((t) => t.merchant_id)])) {
    names.set(id, (await ctx.db.get<{ name: string }>(K.merchant(id), false))?.name ?? "");
  }

  const items: ActivityItem[] = [
    ...charges.map((c) => ({
      id: c.id,
      type: "payment" as const,
      amount_cents: Number(c.amount_cents),
      status: c.status,
      via: c.paid_via,
      who: names.get(c.merchant_id) ?? null,
      at: c.paid_at ?? c.created_at,
    })),
    ...topups.map((t) => ({
      id: t.id,
      type: "topup" as const,
      amount_cents: Number(t.amount_cents),
      status: topupStatus(ctx, t),
      via: "codi" as const,
      who: names.get(t.merchant_id) ?? null,
      at: t.paid_at ?? t.decided_at ?? t.created_at,
    })),
  ]
    .sort(byNewest)
    .slice(0, LIMIT);

  return { items };
}
