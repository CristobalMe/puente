/**
 * Top-ups need the merchant's OK. The customer asks ("$200 at Tienda X"), the merchant accepts or
 * rejects from their app, and only on accept does the CoDi push go to the customer's phone. Money
 * lands in the merchant's CLABE, so the merchant always knows (and agrees to) the balance it owes.
 *
 * El vencimiento ya no es un UPDATE masivo: se deduce al leer (`topupStatus`) y se escribe de paso.
 * Nada que recorrer, y una solicitud vencida nunca se puede aprobar (la condición lo impide).
 */
import { randomUUID } from "node:crypto";
import type { Ctx } from "../context.js";
import { GSI, K } from "../ddb.js";
import { AppError, conflict, notFound } from "../errors.js";
import { createCodi, getPaymentRequest } from "./charges.js";
import { getMerchant, merchantBySlug } from "./merchants.js";
import { getWallet, walletPhone } from "./wallets.js";

export type TopupStatus = "awaiting_merchant" | "approved" | "rejected" | "cancelled" | "paid" | "expired";

export type Topup = {
  id: string;
  wallet_id: string;
  merchant_id: string;
  amount_cents: number;
  status: TopupStatus;
  payment_request_id: string | null;
  created_at: string;
  decided_at: string | null;
  paid_at: string | null;
};

const maskPhone = (p: string | null) => (p ? `··· ${p.slice(-4)}` : null);
const nowIso = () => new Date().toISOString();

/** Hasta cuándo se puede aprobar una solicitud, y hasta cuándo puede pagarse una ya aprobada. */
const approvalCutoff = (ctx: Ctx) => new Date(Date.now() - ctx.cfg.TOPUP_APPROVAL_TTL_S * 1000).toISOString();
const paymentCutoff = (ctx: Ctx) => new Date(Date.now() - (ctx.cfg.CHARGE_TTL_S + 300) * 1000).toISOString();

/**
 * Estado real de la solicitud: lo guardado, salvo que ya se le haya pasado el tiempo.
 * `prStatus` (si se conoce) cierra también las que pey ya dio por vencidas o rechazadas.
 */
export function topupStatus(ctx: Ctx, t: Topup, prStatus?: string | null): TopupStatus {
  if (t.status === "awaiting_merchant" && t.created_at < approvalCutoff(ctx)) return "expired";
  if (t.status === "approved") {
    if (t.created_at < paymentCutoff(ctx)) return "expired";
    if (prStatus === "expired" || prStatus === "rejected") return "expired";
  }
  return t.status;
}

/** Deja el vencimiento escrito, para que el comercio no lo vuelva a ver en su bandeja. */
async function persistExpiry(ctx: Ctx, t: Topup) {
  await ctx.db.update(
    K.topup(t.id),
    "SET #s = :expired, decided_at = if_not_exists(decided_at, :at)",
    { ":expired": "expired", ":at": nowIso(), ":was": t.status },
    { names: { "#s": "status" }, condition: "#s = :was" },
  );
}

/** Igual que antes: estado al día en cada lectura, pero sin recorrer la tabla entera. */
async function resolve(ctx: Ctx, t: Topup, prStatus?: string | null): Promise<TopupStatus> {
  const status = topupStatus(ctx, t, prStatus);
  if (status !== t.status) await persistExpiry(ctx, t);
  return status;
}

export async function requestTopup(ctx: Ctx, walletId: string, merchantSlug: string, amountCents: number) {
  const m = await merchantBySlug(ctx, merchantSlug);
  if (!m) throw notFound("merchant");
  if (m.bank_status !== "ACTIVE") throw conflict("errors.bank_not_active");
  const phone = await walletPhone(ctx, walletId);
  if (!phone) throw new AppError("errors.phone_required", 422);

  // One open request per customer and merchant: a new one replaces the old.
  const open = await ctx.db.query<Topup>({
    index: "GSI2",
    pk: GSI.walletTopups(walletId),
    filter: "#s = :awaiting AND merchant_id = :mid",
    names: { "#s": "status" },
    values: { ":awaiting": "awaiting_merchant", ":mid": m.id },
    limit: 25,
  });
  for (const o of open) {
    await ctx.db.update(K.topup(o.id), "SET #s = :c, decided_at = :at", { ":c": "cancelled", ":at": nowIso(), ":was": "awaiting_merchant" }, {
      names: { "#s": "status" },
      condition: "#s = :was",
    });
  }

  const createdAt = nowIso();
  const t: Topup = {
    id: randomUUID(),
    wallet_id: walletId,
    merchant_id: m.id,
    amount_cents: amountCents,
    status: "awaiting_merchant",
    payment_request_id: null,
    created_at: createdAt,
    decided_at: null,
    paid_at: null,
  };
  await ctx.db.put({
    ...K.topup(t.id),
    ...t,
    GSI1PK: GSI.merchantTopups(m.id),
    GSI1SK: GSI.sort(createdAt, t.id),
    GSI2PK: GSI.walletTopups(walletId),
    GSI2SK: GSI.sort(createdAt, t.id),
  });
  return { id: t.id, status: t.status, amount_cents: t.amount_cents, merchant_name: m.name, sandbox_url: null };
}

/** What the customer's screen polls while it waits for the merchant and then the bank. */
export async function walletTopup(ctx: Ctx, walletId: string, id: string) {
  const t = await ctx.db.get<Topup>(K.topup(id));
  if (!t || t.wallet_id !== walletId) throw notFound("topup");
  const pr = t.payment_request_id ? await getPaymentRequest(ctx, { paymentRequestId: t.payment_request_id }) : undefined;
  const m = await getMerchant(ctx, t.merchant_id);
  return {
    id: t.id,
    status: await resolve(ctx, t, pr?.status),
    amount_cents: Number(t.amount_cents),
    merchant_name: m.name,
    sandbox_url: pr?.pay_url ?? null,
  };
}

export async function cancelTopup(ctx: Ctx, walletId: string, id: string) {
  const done = await ctx.db.update(
    K.topup(id),
    "SET #s = :c, decided_at = :at",
    { ":c": "cancelled", ":at": nowIso(), ":was": "awaiting_merchant", ":wid": walletId },
    { names: { "#s": "status" }, condition: "#s = :was AND wallet_id = :wid" },
  );
  if (!done) throw conflict("errors.topup_not_pending");
}

/** The merchant's inbox: requests waiting for an answer, oldest first. */
export async function merchantTopupInbox(ctx: Ctx, merchantId: string) {
  // Una solicitud sin contestar vence en TOPUP_APPROVAL_TTL_S (15 min), así que siempre está
  // entre las más recientes: no hace falta recorrer todo el historial del comercio.
  const rows = await ctx.db.query<Topup>({
    index: "GSI1",
    pk: GSI.merchantTopups(merchantId),
    filter: "#s = :awaiting",
    names: { "#s": "status" },
    values: { ":awaiting": "awaiting_merchant" },
    limit: 60,
  });
  const out = [];
  for (const t of rows.reverse()) {
    if ((await resolve(ctx, t)) !== "awaiting_merchant") continue;
    const w = await getWallet(ctx, t.wallet_id);
    out.push({
      id: t.id,
      amount_cents: Number(t.amount_cents),
      customer: w?.name ?? null,
      phone: maskPhone(w?.phone ?? null),
      created_at: t.created_at,
    });
  }
  return out;
}

/** Aceptar o rechazar: solo si sigue esperando y no se le pasó el tiempo. */
async function claim(ctx: Ctx, merchantId: string, id: string, to: "approved" | "rejected") {
  const t = await ctx.db.update<Topup>(
    K.topup(id),
    "SET #s = :to, decided_at = :at",
    { ":to": to, ":at": nowIso(), ":was": "awaiting_merchant", ":mid": merchantId, ":cutoff": approvalCutoff(ctx) },
    { names: { "#s": "status" }, condition: "#s = :was AND merchant_id = :mid AND created_at > :cutoff" },
  );
  if (t) return t;
  const existing = await ctx.db.get<Topup>(K.topup(id));
  if (!existing || existing.merchant_id !== merchantId) throw notFound("topup");
  throw conflict("errors.topup_not_pending", { status: await resolve(ctx, existing) });
}

/** Accept: only now does the CoDi push go to the customer's phone, paid into this merchant's CLABE. */
export async function acceptTopup(ctx: Ctx, merchantId: string, id: string, origin?: string) {
  const t = await claim(ctx, merchantId, id, "approved");
  const merchant = await getMerchant(ctx, merchantId);
  try {
    const phone = await walletPhone(ctx, t.wallet_id);
    if (!phone) throw new AppError("errors.phone_required", 422);
    const out = await createCodi(ctx, {
      kind: "push",
      merchantId,
      purpose: "topup",
      walletId: t.wallet_id,
      topupId: id,
      amountCents: Number(t.amount_cents),
      concept: `Saldo ${merchant.name}`,
      phone,
      origin,
    });
    await ctx.db.update(K.topup(id), "SET payment_request_id = :pr", { ":pr": out.payment_request_id }, { condition: "attribute_exists(PK)" });
    return { id, status: "approved" as const };
  } catch (err) {
    // pey said no: put the request back so the merchant can retry or reject it.
    await ctx.db.update(
      K.topup(id),
      "SET #s = :was REMOVE decided_at",
      { ":was": "awaiting_merchant", ":approved": "approved" },
      { names: { "#s": "status" }, condition: "#s = :approved" },
    );
    throw err;
  }
}

export async function rejectTopup(ctx: Ctx, merchantId: string, id: string) {
  await claim(ctx, merchantId, id, "rejected");
  return { id, status: "rejected" as const };
}
