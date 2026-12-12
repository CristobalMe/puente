/**
 * Merchant accounts without API keys: phone + PIN, and the merchant's own CLABE registered in pey
 * as a bank account, so every CoDi payment lands directly in the merchant's account.
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyRequest } from "fastify";
import { readSessionCookie } from "../session-cookie.js";
import type { Ctx } from "../context.js";
import { AppError, conflict, unauthorized } from "../errors.js";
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

// Brute-force guard for 4–6 digit PINs: 5 failures per phone per 15 minutes.
const failures = new Map<string, { n: number; until: number }>();
function guard(phone: string) {
  const f = failures.get(phone);
  if (f && f.until > Date.now() && f.n >= 5) throw new AppError("errors.too_many_attempts", 429);
}
function fail(phone: string) {
  const f = failures.get(phone);
  const fresh = !f || f.until < Date.now();
  failures.set(phone, { n: fresh ? 1 : f!.n + 1, until: fresh ? Date.now() + 15 * 60_000 : f!.until });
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

async function newSession(ctx: Ctx, merchantId: string) {
  const token = randomBytes(32).toString("base64url");
  await ctx.db.query("INSERT INTO merchant_sessions (token_hash, merchant_id) VALUES ($1, $2)", [sha256(token), merchantId]);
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

function peyToAppError(err: unknown): never {
  if (err instanceof PeyError) {
    if (err.status === 400) throw new AppError("errors.bank_rejected", 400, { detail: err.message });
    if (err.status === 401 || err.status === 403) throw new AppError("errors.pey_unauthorized", 502);
    throw new AppError("errors.pey_unavailable", 502, { detail: err.message });
  }
  throw err;
}

export async function signup(
  ctx: Ctx,
  i: { business_name: string; phone: string; pin: string; owner_name: string; clabe: string; entity: BankEntity; tax_id?: string },
) {
  const phone = normalizePhone(i.phone);
  if (!isValidClabe(i.clabe)) throw new AppError("errors.clabe_invalid", 422);
  const taken = await ctx.db.query("SELECT 1 FROM merchants WHERE phone = $1", [phone]);
  if (taken.rowCount) throw conflict("errors.phone_taken");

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

  const m = (
    await ctx.db.query<Merchant>(
      `INSERT INTO merchants (name, slug, phone, pin_hash, owner_name, entity, tax_id, clabe_last4, bank_account_id, bank_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [i.business_name, slugify(i.business_name), phone, await hashPin(i.pin), i.owner_name, i.entity, i.tax_id ?? null, i.clabe.slice(-4), bank.id, bank.status],
    )
  ).rows[0]!;
  return { token: await newSession(ctx, m.id), merchant: publicMerchant(m) };
}

export async function login(ctx: Ctx, phoneRaw: string, pin: string) {
  const phone = normalizePhone(phoneRaw);
  guard(phone);
  const m = (await ctx.db.query<Merchant & { pin_hash: string | null }>("SELECT * FROM merchants WHERE phone = $1", [phone])).rows[0];
  const pinOk = await checkPin(pin, m?.pin_hash ?? NO_ACCOUNT_HASH);
  if (!m || !pinOk) {
    fail(phone);
    throw unauthorized("errors.login_failed");
  }
  failures.delete(phone);
  return { token: await newSession(ctx, m.id), merchant: publicMerchant(m) };
}

export async function logout(ctx: Ctx, req: FastifyRequest) {
  const { token } = sessionToken(ctx, req);
  if (token) await ctx.db.query("DELETE FROM merchant_sessions WHERE token_hash = $1", [sha256(token)]);
}

/** Native apps send a Bearer token; browsers send the HttpOnly session cookie. A Bearer token wins. */
function sessionToken(ctx: Ctx, req: FastifyRequest) {
  const auth = req.headers.authorization ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (bearer) return { token: bearer, viaCookie: false };
  return { token: readSessionCookie(ctx.cfg, req), viaCookie: true };
}

export async function merchantFromRequest(ctx: Ctx, req: FastifyRequest): Promise<Merchant> {
  const { token, viaCookie } = sessionToken(ctx, req);
  if (!token) throw unauthorized();
  // Cookies ride along on requests a hostile page can trigger; a custom header cannot be forged cross-site.
  if (viaCookie && !["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-puente-csrf"] !== "1") {
    throw new AppError("errors.csrf", 403);
  }
  const m = (
    await ctx.db.query<Merchant>(
      `UPDATE merchant_sessions s SET last_used_at = now() FROM merchants m
       WHERE s.token_hash = $1 AND m.id = s.merchant_id
         AND s.last_used_at > now() - make_interval(days => $2::int) RETURNING m.*`,
      [sha256(token), ctx.cfg.SESSION_TTL_DAYS],
    )
  ).rows[0];
  if (!m) throw unauthorized();
  return m;
}

/** While pey is still activating the CLABE for CoDi, ask pey again (at most every 20 s per merchant). */
const lastCheck = new Map<string, number>();
export async function refreshBankStatus(ctx: Ctx, m: Merchant): Promise<Merchant> {
  if (!m.bank_account_id || m.bank_status === "ACTIVE") return m;
  if ((lastCheck.get(m.id) ?? 0) > Date.now() - 20_000) return m;
  lastCheck.set(m.id, Date.now());
  try {
    const b = await ctx.pey.getBankAccount(m.bank_account_id);
    const updated = (
      await ctx.db.query<Merchant>("UPDATE merchants SET bank_status = $2, bank_error = $3 WHERE id = $1 RETURNING *", [
        m.id,
        b.status,
        b.errorMessage ?? null,
      ])
    ).rows[0]!;
    return updated;
  } catch {
    return m;
  }
}
