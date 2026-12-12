import { randomBytes, randomUUID } from "node:crypto";
import type { Ctx } from "../context.js";
import { decodeJws, p256RawToKey, verifyJws } from "../crypto/jws.js";
import { GSI, K, type Item } from "../ddb.js";
import { AppError, conflict, notFound } from "../errors.js";
import { PeyError } from "../pey/types.js";
import { getMerchant } from "./merchants.js";
import { getWallet } from "./wallets.js";

export type Charge = {
  id: string;
  merchant_id: string;
  amount_cents: number;
  description: string | null;
  nonce: string;
  status: "pending" | "paid" | "expired" | "cancelled";
  paid_via: "codi" | "wallet" | null;
  wallet_id: string | null;
  expires_at: string;
  paid_at: string | null;
  created_at: string;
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
const nowIso = () => new Date().toISOString();

export async function createCharge(
  ctx: Ctx,
  merchant: { id: string; name: string; bank_status?: string },
  amountCents: number,
  description?: string,
  origin = ctx.cfg.PUBLIC_API_URL,
) {
  if (merchant.bank_status && merchant.bank_status !== "ACTIVE") throw conflict("errors.bank_not_active", { status: merchant.bank_status });
  // 128 bits de azar: el nonce no se consulta nunca, solo se compara, así que no necesita unicidad forzada.
  const nonce = randomBytes(16).toString("base64url");
  const createdAt = nowIso();
  const charge: Charge = {
    id: randomUUID(),
    merchant_id: merchant.id,
    amount_cents: amountCents,
    description: description ?? null,
    nonce,
    status: "pending",
    paid_via: null,
    wallet_id: null,
    expires_at: new Date(Date.now() + ctx.cfg.CHARGE_TTL_S * 1000).toISOString(),
    paid_at: null,
    created_at: createdAt,
  };
  await ctx.db.put({
    ...K.charge(charge.id),
    ...charge,
    // Historial del comercio, del más nuevo al más viejo.
    GSI1PK: GSI.merchantCharges(merchant.id),
    GSI1SK: GSI.sort(createdAt, charge.id),
  });

  const claims: ChargeRequestClaims = {
    cid: charge.id,
    mid: merchant.id,
    mname: merchant.name,
    amt: charge.amount_cents,
    non: nonce,
    exp: Math.floor(Date.parse(charge.expires_at) / 1000),
  };
  const request = ctx.issuer.sign("puente.req", claims);
  // One QR for both paths: the path opens the online CoDi page, the #fragment carries the signed
  // request for the app. Browsers never send the fragment to the server.
  const qr = `${origin}/p/${charge.id}#${request}`;
  return { charge: publicCharge(charge), request, qr };
}

export function publicCharge(c: Charge) {
  const expired = c.status === "pending" && Date.parse(c.expires_at) < Date.now();
  return {
    id: c.id,
    amount_cents: Number(c.amount_cents),
    description: c.description,
    status: expired ? "expired" : c.status,
    paid_via: c.paid_via,
    expires_at: c.expires_at,
    paid_at: c.paid_at,
  };
}

export async function getCharge(ctx: Ctx, id: string, merchantId?: string) {
  const c = await ctx.db.get<Charge>(K.charge(id));
  if (!c || (merchantId && c.merchant_id !== merchantId)) throw notFound("charge");
  return c;
}

/**
 * El cobro debe seguir vivo. Sin `FOR UPDATE`: quien escriba después repite esta comprobación como
 * condición de la escritura, así que entre esta lectura y el cobro nadie se cuela.
 */
async function assertPending(ctx: Ctx, c: Charge) {
  if (c.status !== "pending") throw conflict("errors.charge_not_pending", { status: c.status });
  if (Date.parse(c.expires_at) < Date.now()) {
    await ctx.db.update(K.charge(c.id), "SET #s = :e", { ":e": "expired" }, { names: { "#s": "status" }, condition: "#s = :p" });
    throw conflict("errors.charge_expired");
  }
}

/**
 * Path B (client offline, merchant online): the merchant scanned the client's signed payment.
 * Las cuatro escrituras van en una sola transacción, así que un monedero no puede gastar dos veces
 * los mismos pesos ni reusar un contador:
 *   0. saldo      -> solo si sigue siendo el que leímos (y alcanza)
 *   1. contador   -> solo si ese contador nunca se usó
 *   2. cobro      -> solo si sigue pendiente
 *   3. movimiento -> rastro en el libro
 */
export async function redeemWalletPayment(ctx: Ctx, merchantId: string, chargeId: string, paymentJws: string) {
  let wid: string;
  try {
    wid = decodeJws(paymentJws).header.kid;
  } catch {
    throw new AppError("errors.payment_malformed", 400);
  }

  const wallet = await getWallet(ctx, wid);
  if (!wallet) throw new AppError("errors.wallet_unknown", 400);
  if (wallet.status !== "active") throw new AppError("errors.wallet_revoked", 403);

  let p: WalletPaymentClaims;
  try {
    p = verifyJws<WalletPaymentClaims>(paymentJws, p256RawToKey(wallet.public_key), "puente.pay").payload;
  } catch {
    throw new AppError("errors.payment_bad_signature", 400);
  }
  if ((p.wid !== undefined && p.wid !== wallet.id) || p.cid !== chargeId) throw new AppError("errors.payment_mismatch", 400);

  const charge = await getCharge(ctx, chargeId, merchantId);
  await assertPending(ctx, charge);
  if (p.non !== charge.nonce || p.amt !== Number(charge.amount_cents)) throw new AppError("errors.payment_mismatch", 400);
  const amount = Number(charge.amount_cents);

  // Reintentos solo por carrera (otro cobro del mismo monedero entre la lectura y la escritura).
  for (let attempt = 0; attempt < 4; attempt++) {
    const balKey = K.balance(wallet.id, merchantId);
    const current = Number((await ctx.db.get<{ balance_cents: number }>(balKey))?.balance_cents ?? 0);
    if (current < amount) throw conflict("errors.insufficient_balance");
    const next = current - amount;
    const at = nowIso();

    const out = await ctx.db.transact([
      ctx.db.tx.update(balKey, "SET balance_cents = :next, updated_at = :at", { ":next": next, ":cur": current, ":at": at }, {
        condition: "balance_cents = :cur",
      }),
      ctx.db.tx.put(
        { ...K.counter(wallet.id, p.ctr), charge_id: charge.id, counter: p.ctr, jws: paymentJws, created_at: at },
        "attribute_not_exists(PK)",
      ),
      ctx.db.tx.update(
        K.charge(charge.id),
        "SET #s = :paid, paid_via = :via, wallet_id = :wid, paid_at = :at, GSI2PK = :g2pk, GSI2SK = :g2sk",
        {
          ":paid": "paid",
          ":via": "wallet",
          ":wid": wallet.id,
          ":at": at,
          ":pending": "pending",
          ":now": at,
          ":g2pk": GSI.walletCharges(wallet.id),
          ":g2sk": GSI.sort(at, charge.id),
        },
        { names: { "#s": "status" }, condition: "#s = :pending AND expires_at > :now" },
      ),
      ctx.db.tx.put({
        ...K.ledger(wallet.id, at, randomBytes(4).toString("hex")),
        merchant_id: merchantId,
        kind: "spend",
        amount_cents: -amount,
        charge_id: charge.id,
        created_at: at,
      }),
    ]);

    if (out.ok) {
      const receipt = ctx.issuer.sign("puente.rcpt", {
        cid: charge.id,
        wid: wallet.id,
        mid: merchantId,
        amt: amount,
        bal: next,
        ctr: p.ctr,
        iat: nowS(),
      });
      return { receipt, balance_cents: next };
    }
    if (out.failed.includes(1)) throw conflict("errors.counter_reused");
    if (out.failed.includes(2)) {
      // El cobro dejó de estar pendiente mientras tanto (lo pagó CoDi, o venció).
      await assertPending(ctx, await getCharge(ctx, chargeId, merchantId));
      throw conflict("errors.charge_not_pending");
    }
    // Falló (0): el saldo cambió. Se vuelve a leer y se reintenta.
  }
  throw conflict("errors.insufficient_balance");
}

type PaymentRequest = {
  id: string;
  merchant_id: string;
  purpose: "charge" | "topup";
  kind: "qr" | "push";
  charge_id: string | null;
  wallet_id: string | null;
  topup_id: string | null;
  amount_cents: number;
  provider_ref: string;
  qr_string: string | null;
  pay_url: string | null;
  status: "pending" | "paid" | "rejected" | "expired" | "needs_refund";
  transaction_id: string | null;
  created_at: string;
};

export async function getPaymentRequest(ctx: Ctx, ref: { paymentRequestId?: string; providerRef?: string }) {
  let id = ref.paymentRequestId;
  if (!id && ref.providerRef) {
    id = (await ctx.db.get<{ payment_request_id: string }>(K.providerRef(ref.providerRef)))?.payment_request_id;
  }
  return id ? await ctx.db.get<PaymentRequest>(K.paymentRequest(id)) : undefined;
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
    topupId?: string;
    amountCents: number;
    concept: string;
    phone?: string;
    origin?: string;
  },
) {
  const m = await getMerchant(ctx, i.merchantId);
  if (m.bank_status !== "ACTIVE") throw conflict("errors.bank_not_active", { status: m.bank_status });
  const id = randomUUID();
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
      if (err.status === 401 || err.status === 403) throw new AppError("errors.pey_unauthorized", 502);
      throw new AppError("errors.pey_unavailable", 502, { detail: err.message });
    }
    throw err;
  }
  const createdAt = nowIso();
  const pr: Item = {
    ...K.paymentRequest(id),
    id,
    merchant_id: i.merchantId,
    purpose: i.purpose,
    kind: i.kind,
    charge_id: i.chargeId ?? null,
    wallet_id: i.walletId ?? null,
    topup_id: i.topupId ?? null,
    amount_cents: i.amountCents,
    provider_ref: providerRef,
    qr_string: qrString,
    pay_url: sandboxUrl ?? null,
    status: "pending",
    transaction_id: null,
    created_at: createdAt,
    // Índice ralo: el poller solo recorre lo que sigue pendiente (ver pollOnce).
    GSI1PK: GSI.pendingRequests,
    GSI1SK: GSI.sort(createdAt, id),
    ...(i.chargeId ? { GSI2PK: GSI.chargeRequests(i.chargeId), GSI2SK: GSI.sort(createdAt, id) } : {}),
  };
  // El puntero por provider_ref es lo que deja al webhook de pey encontrar la solicitud por su id de pey.
  await ctx.db.transact([
    ctx.db.tx.put(pr, "attribute_not_exists(PK)"),
    ctx.db.tx.put({ ...K.providerRef(providerRef), payment_request_id: id }, "attribute_not_exists(PK)"),
  ]);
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
    await ctx.db.query<PaymentRequest>({
      index: "GSI2",
      pk: GSI.chargeRequests(chargeId),
      filter: "#s = :pending AND kind = :qr",
      names: { "#s": "status" },
      values: { ":pending": "pending", ":qr": "qr" },
      limit: 1,
    })
  )[0];
  if (existing?.qr_string && (!origin || ctx.pey.mode === "live" || existing.qr_string.startsWith(origin))) {
    return { payment_request_id: existing.id, qr_string: existing.qr_string };
  }
  const out = await createCodi(ctx, {
    kind: "qr",
    merchantId: charge.merchant_id,
    purpose: "charge",
    chargeId,
    amountCents: Number(charge.amount_cents),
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
    amountCents: Number(charge.amount_cents),
    concept: charge.description ?? "",
    phone,
    origin,
  });
}

/** Una solicitud CoDi liquidada sale del índice ralo de pendientes. */
const SETTLE_PR = "SET #s = :s, transaction_id = :tx, settled_at = :at REMOVE GSI1PK, GSI1SK";

async function closePaymentRequest(ctx: Ctx, id: string, status: "needs_refund" | "rejected" | "expired", transactionId?: string) {
  await ctx.db.update(
    K.paymentRequest(id),
    SETTLE_PR,
    { ":s": status, ":tx": transactionId ?? null, ":at": nowIso(), ":pending": "pending" },
    { names: { "#s": "status" }, condition: "#s = :pending" },
  );
}

/**
 * Marks a CoDi request paid. Called by the webhook, the poller and the sandbox bank; idempotent
 * (a payment_request settles once, and a pey transactionId is accepted once: el puntero PTX# no
 * admite dos dueños).
 * - topup  -> credits the wallet balance at that merchant
 * - charge -> marks the charge paid via CoDi; if the wallet already paid it, flags a refund
 */
export async function settlePayment(
  ctx: Ctx,
  ref: { paymentRequestId?: string; providerRef?: string },
  transactionId: string,
  amountCents?: number,
): Promise<{ outcome: string; chargeId?: string }> {
  const pr = await getPaymentRequest(ctx, ref);
  if (!pr) return { outcome: "unknown_ref" };
  if (pr.status !== "pending") return { outcome: "already_settled" };
  const amount = Number(pr.amount_cents);
  if (amountCents !== undefined && amountCents !== amount) {
    // Pagaron otra cantidad: el dinero ya se movió, así que queda marcado para devolver a mano.
    await closePaymentRequest(ctx, pr.id, "needs_refund", transactionId);
    return { outcome: "amount_mismatch" };
  }

  const at = nowIso();
  const paidPr = ctx.db.tx.update(K.paymentRequest(pr.id), SETTLE_PR, { ":s": "paid", ":tx": transactionId, ":at": at, ":pending": "pending" }, {
    names: { "#s": "status" },
    condition: "#s = :pending",
  });
  // Un transactionId de pey se acepta una sola vez, venga del webhook, del poller o del sandbox.
  const txPointer = ctx.db.tx.put({ ...K.peyTx(transactionId), payment_request_id: pr.id, created_at: at }, "attribute_not_exists(PK)");

  if (pr.purpose === "topup") {
    const credit = ctx.db.tx.update(
      K.balance(pr.wallet_id!, pr.merchant_id),
      "ADD balance_cents :amt SET updated_at = :at",
      { ":amt": amount, ":at": at },
    );
    const ledger = ctx.db.tx.put({
      ...K.ledger(pr.wallet_id!, at, randomBytes(4).toString("hex")),
      merchant_id: pr.merchant_id,
      kind: "topup",
      amount_cents: amount,
      payment_request_id: pr.id,
      created_at: at,
    });
    const items = [paidPr, txPointer, credit, ledger];
    if (pr.topup_id) {
      items.push(
        ctx.db.tx.update(K.topup(pr.topup_id), "SET #s = :paid, paid_at = :at", { ":paid": "paid", ":at": at }, {
          names: { "#s": "status" },
          condition: "attribute_exists(PK)",
        }),
      );
    }
    let out = await ctx.db.transact(items);
    // La recarga desapareció (imposible salvo borrado manual): se abona igual y queda en el log.
    if (!out.ok && out.failed.length === 1 && out.failed[0] === 4) {
      ctx.log.warn({ pr: pr.id, topup: pr.topup_id }, "topup item missing; crediting balance anyway");
      out = await ctx.db.transact(items.slice(0, 4));
    }
    if (!out.ok) return { outcome: out.failed.includes(1) ? "duplicate" : "already_settled" };
    return { outcome: "topup_credited" };
  }

  const charge = await ctx.db.get<Charge>(K.charge(pr.charge_id!));
  if (!charge) return { outcome: "unknown_ref" };
  const paidCharge = ctx.db.tx.update(
    K.charge(charge.id),
    // El monedero que pagó con datos queda anotado en el cobro: así sale en su historial.
    `SET #s = :paid, paid_via = :via, paid_at = :at${pr.wallet_id ? ", wallet_id = :wid, GSI2PK = :g2pk, GSI2SK = :g2sk" : ""}`,
    {
      ":paid": "paid",
      ":via": "codi",
      ":at": at,
      ":pending": "pending",
      ...(pr.wallet_id ? { ":wid": pr.wallet_id, ":g2pk": GSI.walletCharges(pr.wallet_id), ":g2sk": GSI.sort(at, charge.id) } : {}),
    },
    { names: { "#s": "status" }, condition: "#s = :pending" },
  );

  const out = await ctx.db.transact([paidCharge, paidPr, txPointer]);
  if (out.ok) return { outcome: "charge_paid", chargeId: charge.id };
  if (out.failed.includes(2)) return { outcome: "duplicate" };
  if (out.failed.includes(1)) return { outcome: "already_settled" };
  // Paid twice (wallet won the race, or the charge was cancelled). Money moved, so it must go back.
  await closePaymentRequest(ctx, pr.id, "needs_refund", transactionId);
  return { outcome: "needs_refund" };
}
