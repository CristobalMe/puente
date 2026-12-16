/**
 * Merchant accounts without API keys: phone + PIN, and the merchant's own CLABE registered in pey
 * as a bank account, so every CoDi payment lands directly in the merchant's account.
 *
 * Unicidad del celular y del slug: items "puntero" escritos en la misma transacción que el perfil
 * (ver src/ddb.ts). Dos altas simultáneas con el mismo celular: solo una gana.
 */
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyRequest } from "fastify";
import { readSessionCookie } from "../session-cookie.js";
import type { Ctx } from "../context.js";
import { K, type Item } from "../ddb.js";
import { AppError, conflict, notFound, unauthorized } from "../errors.js";
import { PeyError, type BankEntity } from "../pey/types.js";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export type Merchant = {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  owner_name: string | null;
  clabe_last4: string | null;
  bank_account_id: string | null;
  bank_status: "NONE" | "PENDING" | "PROCESSING" | "ACTIVE" | "ERROR";
  bank_error: string | null;
};

type MerchantItem = Merchant & { pin_hash?: string | null; created_at: string };

export const normalizePhone = (p: string) => p.replace(/\D/g, "").slice(-10);

/** CLABE: 18 digits, last one is a check digit (weights 3,7,1 · sum mod 10). */
export function isValidClabe(clabe: string) {
  if (!/^\d{18}$/.test(clabe)) return false;
  const w = [3, 7, 1];
  const sum = [...clabe.slice(0, 17)].reduce((acc, d, i) => acc + ((Number(d) * w[i % 3]!) % 10), 0);
  return (10 - (sum % 10)) % 10 === Number(clabe[17]);
}

async function hashPin(pin: string) {
  const salt = randomBytes(16);
  const key = await scrypt(pin, salt, 32);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

async function checkPin(pin: string, stored: string | null) {
  if (!stored) return false;
  const [, salt, key] = stored.split("$");
  if (!salt || !key) return false;
  const got = await scrypt(pin, Buffer.from(salt, "base64"), 32);
  const want = Buffer.from(key, "base64");
  return got.length === want.length && timingSafeEqual(got, want);
}

// Checked against when the phone is unknown, so a wrong phone costs the same time as a wrong PIN
// (otherwise response time reveals which phones have an account).
const NO_ACCOUNT_HASH = `scrypt$${Buffer.alloc(16).toString("base64")}$${Buffer.alloc(32).toString("base64")}`;

// Brute-force guard for 4–6 digit PINs: 5 failures per phone per 15 minutes. Vive en DynamoDB, no en
// memoria: con Lambda cada intento puede caer en un proceso distinto y un contador local no serviría.
const PIN_MAX = 5;
const PIN_WINDOW_MS = 15 * 60_000;
const pinFailKey = (phone: string) => ({ PK: `PINFAIL#${phone}`, SK: "COUNT" });

async function guard(ctx: Ctx, phone: string) {
  const f = await ctx.db.get<{ n: number; until: number }>(pinFailKey(phone));
  if (f && f.until > Date.now() && f.n >= PIN_MAX) throw new AppError("errors.too_many_attempts", 429);
  return f;
}

async function fail(ctx: Ctx, phone: string, f: { n: number; until: number } | undefined) {
  const fresh = !f || f.until < Date.now();
  const until = fresh ? Date.now() + PIN_WINDOW_MS : f!.until;
  await ctx.db.put({ ...pinFailKey(phone), n: fresh ? 1 : f!.n + 1, until, ttl: Math.ceil(until / 1000) + 60 });
}

function slugify(name: string) {
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${base || "comercio"}-${randomBytes(2).toString("hex")}`;
}

/** El item de sesión caduca solo: DynamoDB TTL borra lo que ya no vale. */
async function newSession(ctx: Ctx, merchantId: string) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date().toISOString();
  await ctx.db.put({
    ...K.session(sha256(token)),
    merchant_id: merchantId,
    created_at: now,
    last_used_at: now,
    ttl: Math.ceil(Date.now() / 1000) + ctx.cfg.SESSION_TTL_DAYS * 86_400,
  });
  return token;
}

export function publicMerchant(m: Merchant) {
  return {
    id: m.id,
    name: m.name,
    slug: m.slug,
    phone: m.phone,
    owner_name: m.owner_name,
    clabe_last4: m.clabe_last4,
    bank_status: m.bank_status,
    bank_error: m.bank_error,
    can_charge: m.bank_status === "ACTIVE",
  };
}

/** Lo que va en el item del comercio (y sus punteros de unicidad). */
export function merchantItem(m: MerchantItem): Item {
  return {
    ...K.merchant(m.id),
    ...m,
    // Lista de comercios ordenada por nombre (GET /v1/merchants).
    GSI1PK: "MERCHANTS",
    GSI1SK: `${m.name.toLowerCase()}#${m.id}`,
  };
}

function peyToAppError(err: unknown): never {
  if (err instanceof PeyError) {
    if (err.status === 400) throw new AppError("errors.bank_rejected", 400, { detail: err.message });
    if (err.status === 401 || err.status === 403) throw new AppError("errors.pey_unauthorized", 502);
    throw new AppError("errors.pey_unavailable", 502, { detail: err.message });
  }
  throw err;
}

export async function getMerchant(ctx: Ctx, id: string): Promise<MerchantItem> {
  const m = await ctx.db.get<MerchantItem>(K.merchant(id));
  if (!m) throw notFound("merchant");
  return m;
}

export async function merchantByPhone(ctx: Ctx, phone: string): Promise<MerchantItem | undefined> {
  const p = await ctx.db.get<{ merchant_id: string }>(K.merchantPhone(phone));
  return p ? await ctx.db.get<MerchantItem>(K.merchant(p.merchant_id)) : undefined;
}

export async function merchantBySlug(ctx: Ctx, slug: string): Promise<MerchantItem | undefined> {
  const p = await ctx.db.get<{ merchant_id: string }>(K.merchantSlug(slug));
  return p ? await ctx.db.get<MerchantItem>(K.merchant(p.merchant_id)) : undefined;
}

export async function signup(
  ctx: Ctx,
  i: { business_name: string; phone: string; pin: string; owner_name: string; clabe: string; entity: BankEntity; tax_id?: string },
) {
  const phone = normalizePhone(i.phone);
  if (!isValidClabe(i.clabe)) throw new AppError("errors.clabe_invalid", 422);
  if (await ctx.db.get(K.merchantPhone(phone))) throw conflict("errors.phone_taken");

  // Register the payout account in pey first: if pey refuses the CLABE, no half-created merchant is left behind.
  let bank: { id: string; status: string };
  try {
    bank = await ctx.pey.registerBankAccount({
      alias: i.business_name,
      name: i.owner_name,
      clabe: i.clabe,
      entity: i.entity,
      taxId: i.tax_id?.toUpperCase(),
    });
  } catch (err) {
    peyToAppError(err);
  }

  const m: MerchantItem = {
    id: randomUUID(),
    name: i.business_name,
    slug: slugify(i.business_name),
    phone,
    pin_hash: await hashPin(i.pin),
    owner_name: i.owner_name,
    clabe_last4: i.clabe.slice(-4),
    bank_account_id: bank.id,
    bank_status: bank.status as Merchant["bank_status"],
    bank_error: null,
    created_at: new Date().toISOString(),
  };
  const out = await ctx.db.transact([
    ctx.db.tx.put({ ...merchantItem(m), entity: i.entity, tax_id: i.tax_id ?? null }, "attribute_not_exists(PK)"),
    ctx.db.tx.put({ ...K.merchantPhone(phone), merchant_id: m.id }, "attribute_not_exists(PK)"),
    ctx.db.tx.put({ ...K.merchantSlug(m.slug), merchant_id: m.id }, "attribute_not_exists(PK)"),
  ]);
  // Solo el puntero del celular puede chocar de verdad (el id y el slug llevan azar).
  if (!out.ok) throw conflict("errors.phone_taken");
  return { token: await newSession(ctx, m.id), merchant: publicMerchant(m) };
}

export async function login(ctx: Ctx, phoneRaw: string, pin: string) {
  const phone = normalizePhone(phoneRaw);
  const failures = await guard(ctx, phone);
  const m = await merchantByPhone(ctx, phone);
  const pinOk = await checkPin(pin, m?.pin_hash ?? NO_ACCOUNT_HASH);
  if (!m || !pinOk) {
    await fail(ctx, phone, failures);
    throw unauthorized("errors.login_failed");
  }
  if (failures) await ctx.db.delete(pinFailKey(phone));
  return { token: await newSession(ctx, m.id), merchant: publicMerchant(m) };
}

export async function logout(ctx: Ctx, req: FastifyRequest) {
  const { token } = sessionToken(ctx, req);
  if (token) await ctx.db.delete(K.session(sha256(token)));
}

/** Native apps send a Bearer token; browsers send the HttpOnly session cookie. A Bearer token wins. */
function sessionToken(ctx: Ctx, req: FastifyRequest) {
  const auth = req.headers.authorization ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (bearer) return { token: bearer, viaCookie: false };
  return { token: readSessionCookie(ctx.cfg, req), viaCookie: true };
}

// `last_used_at` solo se reescribe cuando ya envejeció: así una pantalla que consulta cada 2 s no
// cuesta una escritura por consulta (el TTL del item se mueve con ella).
const SESSION_TOUCH_MS = 60 * 60_000;

export async function merchantFromRequest(ctx: Ctx, req: FastifyRequest): Promise<MerchantItem> {
  const { token, viaCookie } = sessionToken(ctx, req);
  if (!token) throw unauthorized();
  // Cookies ride along on requests a hostile page can trigger; a custom header cannot be forged cross-site.
  if (viaCookie && !["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-puente-csrf"] !== "1") {
    throw new AppError("errors.csrf", 403);
  }
  const key = K.session(sha256(token));
  const s = await ctx.db.get<{ merchant_id: string; last_used_at: string }>(key);
  const ttlMs = ctx.cfg.SESSION_TTL_DAYS * 86_400_000;
  if (!s || Date.parse(s.last_used_at) < Date.now() - ttlMs) throw unauthorized();
  if (Date.parse(s.last_used_at) < Date.now() - SESSION_TOUCH_MS) {
    await ctx.db.update(key, "SET last_used_at = :now, #ttl = :ttl", {
      ":now": new Date().toISOString(),
      ":ttl": Math.ceil((Date.now() + ttlMs) / 1000),
    }, { names: { "#ttl": "ttl" }, condition: "attribute_exists(PK)" });
  }
  const m = await ctx.db.get<MerchantItem>(K.merchant(s.merchant_id));
  if (!m) throw unauthorized();
  return m;
}

/** While pey is still activating the CLABE for CoDi, ask pey again (at most every 20 s per merchant). */
export async function refreshBankStatus(ctx: Ctx, m: MerchantItem): Promise<MerchantItem> {
  if (!m.bank_account_id || m.bank_status === "ACTIVE") return m;
  // En modo de prueba el banco simulado contesta ACTIVE a todo. A una cuenta de pey de verdad no se
  // le pregunta ahí: diría que ya puede cobrar sin que pey la haya activado, y al volver a producción
  // ese "ACTIVE" se quedaría pegado (esta función no vuelve a preguntar cuando ya está ACTIVE).
  if (ctx.pey.mode === "sandbox" && !m.bank_account_id.startsWith("sbx_")) return m;
  const checkedAt = Date.parse((m as Item).bank_checked_at ?? 0) || 0;
  if (checkedAt > Date.now() - 20_000) return m;
  try {
    const b = await ctx.pey.getBankAccount(m.bank_account_id);
    const updated = await ctx.db.update<MerchantItem>(
      K.merchant(m.id),
      "SET bank_status = :s, bank_error = :e, bank_checked_at = :at",
      { ":s": b.status, ":e": b.errorMessage ?? null, ":at": new Date().toISOString() },
      { condition: "attribute_exists(PK)" },
    );
    return updated ?? m;
  } catch {
    return m;
  }
}
