import { randomUUID } from "node:crypto";
import type { Ctx } from "../context.js";
import { decodeJws, p256RawToKey, verifyJws } from "../crypto/jws.js";
import { K } from "../ddb.js";
import { AppError, unauthorized } from "../errors.js";
import { normalizePhone } from "./merchants.js";

export type Wallet = { id: string; public_key: string; status: "active" | "revoked"; phone: string | null; name: string | null };

/** Alta (o reencuentro) del monedero. La llave pública es la identidad: un puntero la hace única. */
export async function registerWallet(ctx: Ctx, publicKey: string, phone?: string, name?: string) {
  try {
    p256RawToKey(publicKey);
  } catch {
    throw new AppError("errors.wallet_bad_key", 400);
  }
  // TODO(prod): require Android Key Attestation / iOS App Attest before trusting the key.
  const normalized = phone ? normalizePhone(phone) : null;

  const existing = await ctx.db.get<{ wallet_id: string }>(K.walletKey(publicKey));
  if (existing) return updateProfile(ctx, existing.wallet_id, normalized, name ?? null);

  const w: Wallet = { id: randomUUID(), public_key: publicKey, status: "active", phone: normalized, name: name ?? null };
  const out = await ctx.db.transact([
    ctx.db.tx.put({ ...K.wallet(w.id), ...w, created_at: new Date().toISOString() }, "attribute_not_exists(PK)"),
    ctx.db.tx.put({ ...K.walletKey(publicKey), wallet_id: w.id }, "attribute_not_exists(PK)"),
  ]);
  if (out.ok) return { id: w.id, status: w.status };
  // Dos altas a la vez con la misma llave: gana una, la otra se suma a ella.
  const winner = await ctx.db.get<{ wallet_id: string }>(K.walletKey(publicKey));
  if (!winner) throw new AppError("errors.wallet_bad_key", 409);
  return updateProfile(ctx, winner.wallet_id, normalized, name ?? null);
}

/** Igual que el `COALESCE(EXCLUDED.x, wallets.x)` de antes: un alta nueva no borra lo que ya había. */
async function updateProfile(ctx: Ctx, walletId: string, phone: string | null, name: string | null) {
  const sets: string[] = [];
  const values: Record<string, unknown> = {};
  if (phone) (sets.push("phone = :p"), (values[":p"] = phone));
  if (name) (sets.push("#name = :n"), (values[":n"] = name));
  const w = sets.length
    ? await ctx.db.update<Wallet>(K.wallet(walletId), `SET ${sets.join(", ")}`, values, {
        condition: "attribute_exists(PK)",
        names: name ? { "#name": "name" } : undefined,
      })
    : await ctx.db.get<Wallet>(K.wallet(walletId));
  if (!w) throw new AppError("errors.wallet_unknown", 404);
  return { id: w.id, status: w.status };
}

export async function getWallet(ctx: Ctx, id: string): Promise<Wallet | undefined> {
  return ctx.db.get<Wallet>(K.wallet(id));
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
  const wallet = await getWallet(ctx, wid);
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

/** Saldo por comercio: los items BAL# cuelgan del monedero, así que es una sola consulta. */
export async function walletBalances(ctx: Ctx, walletId: string) {
  const balances = await ctx.db.query<{ SK: string; balance_cents: number }>({
    pk: K.wallet(walletId).PK,
    sk: { op: "begins_with", value: "BAL#" },
  });
  const merchants = await Promise.all(
    balances.map((b) => ctx.db.get<{ id: string; name: string; slug: string }>(K.merchant(b.SK.slice(4)), false)),
  );
  return balances
    .map((b, i) => ({
      merchant_id: b.SK.slice(4),
      merchant_name: merchants[i]?.name ?? "",
      merchant_slug: merchants[i]?.slug ?? "",
      balance_cents: Number(b.balance_cents),
    }))
    .filter((b) => b.merchant_name)
    .sort((a, b) => a.merchant_name.localeCompare(b.merchant_name, "es-MX"));
}

export async function walletPhone(ctx: Ctx, walletId: string) {
  return (await getWallet(ctx, walletId))?.phone ?? null;
}

export async function updateWalletPhone(ctx: Ctx, walletId: string, phone: string) {
  await ctx.db.update(K.wallet(walletId), "SET phone = :p", { ":p": normalizePhone(phone) }, { condition: "attribute_exists(PK)" });
}
