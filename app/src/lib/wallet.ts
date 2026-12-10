/**
 * Client wallet: P-256 key pair + pinned issuer key + offline cache.
 *
 * MVP: the secret key lives in SecureStore (Keychain / Android Keystore-encrypted) and every payment is
 * gated by device biometrics/PIN (expo-local-authentication).
 * Production: move the key into the Secure Enclave / StrongBox with a native module, so the key itself
 * requires biometrics to sign and can never be exported; add Key Attestation at registration.
 */
import "./random";
import * as LocalAuthentication from "expo-local-authentication";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import * as Storage from "./storage";
import { api, ApiError } from "./api";
import { fromHex, newKeyPair, signJws, toHex, verifyIssuerJws, type Jwk } from "./jws.ts";
import type { ChargeRequest, Receipt } from "./qr.ts";
import { randomBytes } from "./random";

const K = { secret: "puente.wallet.sk", state: "puente.wallet.state" };

export type Balance = { merchant_id: string; merchant_name: string; merchant_slug: string; balance_cents: number };
type State = { walletId: string; publicKey: string; counter: number; issuer: Jwk | null; balances: Balance[]; syncedAt: string | null };

let state: State | null = null;
let secret: Uint8Array | null = null;

async function save() {
  if (state) await Storage.setItem(K.state, JSON.stringify(state));
}

export async function loadWallet(): Promise<State | null> {
  if (state) return state;
  const raw = await Storage.getItem(K.state);
  state = raw ? (JSON.parse(raw) as State) : null;
  return state;
}

/** Like loadWallet(), but fails with a clean ApiError instead of letting callers null-assert. */
async function requireWallet(): Promise<State> {
  const s = await loadWallet();
  if (!s) throw new ApiError("errors.wallet_missing", 0);
  return s;
}

async function secretKey() {
  if (secret) return secret;
  const hex = await Storage.getItem(K.secret);
  if (!hex) throw new ApiError("errors.wallet_missing", 0);
  secret = fromHex(hex);
  return secret;
}

/** Needs internet once: creates the key pair, registers the public key and pins the issuer key. */
export async function activateWallet(phone: string, name?: string) {
  const existing = await loadWallet();
  if (existing) return existing;
  const kp = newKeyPair(randomBytes(48));
  const { id } = await api<{ id: string }>("/v1/wallets", {
    body: { public_key: kp.publicKeyB64, phone, ...(name ? { name } : {}) },
  });
  await Storage.setItem(K.secret, toHex(kp.secretKey), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  secret = kp.secretKey;
  state = { walletId: id, publicKey: kp.publicKeyB64, counter: 0, issuer: null, balances: [], syncedAt: null };
  await refreshIssuer();
  await save();
  return state;
}

export async function refreshIssuer() {
  const { keys } = await api<{ keys: Jwk[] }>("/v1/issuer/jwks");
  if (state && keys[0]) {
    state.issuer = keys[0];
    await save();
  }
}

async function authHeader() {
  const s = await requireWallet();
  return { "x-wallet-auth": signJws(await secretKey(), s.walletId, "puente.auth", { wid: s.walletId, iat: Math.floor(Date.now() / 1000) }) };
}

/** Online: refresh balances from the server (source of truth). Offline callers just read `state.balances`. */
export async function syncBalances() {
  const s = await requireWallet();
  const res = await api<{ balances: Balance[] }>("/v1/wallets/me/balances", { headers: await authHeader() });
  s.balances = res.balances;
  s.syncedAt = new Date().toISOString();
  await save();
  return s.balances;
}

export type TopupStatus = "awaiting_merchant" | "approved" | "rejected" | "cancelled" | "paid" | "expired";
export type Topup = { id: string; status: TopupStatus; amount_cents: number; merchant_name: string; sandbox_url: string | null };

/** Online: asks the merchant for a top-up. The CoDi push to this phone only goes out once the merchant accepts. */
export async function requestTopup(merchantSlug: string, amountCents: number) {
  return api<Topup>("/v1/wallets/me/topups", { headers: await authHeader(), body: { merchant_slug: merchantSlug, amount_cents: amountCents } });
}

export async function topupStatus(id: string) {
  return api<Topup>(`/v1/wallets/me/topups/${id}`, { headers: await authHeader() });
}

export async function cancelTopup(id: string) {
  return api<{ ok: true }>(`/v1/wallets/me/topups/${id}/cancel`, { headers: await authHeader(), body: {} });
}

export type ActivityItem = {
  id: string;
  type: "payment" | "topup";
  amount_cents: number;
  status: string;
  via: "codi" | "wallet" | null;
  who: string | null;
  at: string;
};
const ACTIVITY_KEY = "puente.wallet.activity";

/** History; the last copy is kept so it still shows without internet. */
export async function walletActivity(online: boolean): Promise<{ items: ActivityItem[]; cached: boolean }> {
  if (online) {
    try {
      const { items } = await api<{ items: ActivityItem[] }>("/v1/wallets/me/activity", { headers: await authHeader() });
      await Storage.setItem(ACTIVITY_KEY, JSON.stringify(items));
      return { items, cached: false };
    } catch {
      /* fall back to the saved copy */
    }
  }
  const raw = await Storage.getItem(ACTIVITY_KEY);
  return { items: raw ? (JSON.parse(raw) as ActivityItem[]) : [], cached: true };
}

/** Online: pay a scanned charge straight from the bank account (CoDi push to this phone). */
export async function pushForCharge(chargeId: string) {
  return api<{ payment_request_id: string; sandbox_url: string | null }>(`/v1/wallets/me/charges/${chargeId}/push`, {
    headers: await authHeader(),
    body: {},
  });
}

export const chargeStatus = (chargeId: string) => api<{ status: string; paid_via: string | null }>(`/p/${chargeId}/status`);

/** Offline: proves a merchant QR is genuine with the pinned issuer key. */
export async function verifyChargeRequest(token: string): Promise<ChargeRequest> {
  const s = await loadWallet();
  if (!s?.issuer) throw new ApiError("errors.wallet_missing", 0);
  const req = verifyIssuerJws<ChargeRequest>(token, s.issuer, "puente.req");
  if (req.exp * 1000 < Date.now()) throw new ApiError("errors.charge_expired", 0);
  return req;
}

/** Offline: biometrics/PIN, then sign the payment. The merchant's device sends it to the backend. */
export async function signPayment(req: ChargeRequest, prompt: string) {
  // Web (demo only) has no device biometrics: the explicit "Pagar" press is the confirmation.
  if (Platform.OS !== "web") {
    const auth = await LocalAuthentication.authenticateAsync({ promptMessage: prompt });
    if (!auth.success) throw new ApiError("errors.auth_cancelled", 0);
  }
  const s = await requireWallet();
  s.counter += 1; // persisted before showing the QR: a counter is never reused, even if the app crashes
  await save();
  // Kept short so the QR stays easy to scan: the wallet id travels in the header (kid);
  // nonce + counter are the replay guards.
  return signJws(await secretKey(), s.walletId, "puente.pay", { cid: req.cid, amt: req.amt, non: req.non, ctr: s.counter });
}

/** Offline: the merchant's receipt QR updates the cached balance. */
export async function applyReceipt(token: string) {
  const s = await requireWallet();
  if (!s.issuer) throw new ApiError("errors.wallet_missing", 0);
  const r = verifyIssuerJws<Receipt>(token, s.issuer, "puente.rcpt");
  if (r.wid !== s.walletId) throw new ApiError("errors.payment_mismatch", 0);
  s.balances = s.balances.map((b) => (b.merchant_id === r.mid ? { ...b, balance_cents: r.bal } : b));
  await save();
  return r;
}
