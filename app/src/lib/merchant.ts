import * as SecureStore from "expo-secure-store";
import { api } from "./api";

/** Merchant side ("Cobrar"). The device authenticates with the merchant's API key. */
const KEY = "puente.merchant.key";
let key: string | null = null;

export type Merchant = { id: string; name: string; slug: string };
export type Charge = { id: string; amount_cents: number; status: "pending" | "paid" | "expired" | "cancelled"; paid_via: "codi" | "wallet" | null; expires_at: string };

const headers = () => ({ authorization: `Bearer ${key}` });

export async function loadMerchantKey() {
  key = key ?? (await SecureStore.getItemAsync(KEY));
  return key;
}

export async function signInMerchant(apiKey: string) {
  key = apiKey.trim();
  const me = await api<Merchant>("/v1/merchant/me", { headers: headers() });
  await SecureStore.setItemAsync(KEY, key);
  return me;
}

export async function signOutMerchant() {
  key = null;
  await SecureStore.deleteItemAsync(KEY);
}

export const me = () => api<Merchant>("/v1/merchant/me", { headers: headers() });

export const createCharge = (amountCents: number) =>
  api<{ charge: Charge; qr: string; request: string }>("/v1/merchant/charges", { headers: headers(), body: { amount_cents: amountCents } });

export const getCharge = (id: string) => api<Charge>(`/v1/merchant/charges/${id}`, { headers: headers() });

export const redeem = (id: string, payment: string) =>
  api<{ receipt: string; balance_cents: number }>(`/v1/merchant/charges/${id}/redeem`, { headers: headers(), body: { payment } });
