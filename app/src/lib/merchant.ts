import { api } from "./api";
import * as Storage from "./storage";

/** Merchant side ("Cobrar"). Phone + PIN sign-in; the session token stays in secure storage. */
const KEY = "puente.merchant.session";
const ID_KEY = "puente.merchant.id";
let token: string | null = null;

export type Merchant = {
  id: string;
  name: string;
  slug: string;
  phone: string;
  owner_name: string;
  clabe_last4: string | null;
  bank_status: "NONE" | "PENDING" | "PROCESSING" | "ACTIVE" | "ERROR";
  bank_error: string | null;
  can_charge: boolean;
};
export type Charge = { id: string; amount_cents: number; status: "pending" | "paid" | "expired" | "cancelled"; paid_via: "codi" | "wallet" | null; expires_at: string };

const headers = () => ({ authorization: `Bearer ${token}` });

export async function loadSession() {
  token = token ?? (await Storage.getItem(KEY));
  return token;
}

async function keep(out: { token: string; merchant: Merchant }) {
  token = out.token;
  await Storage.setItem(KEY, out.token);
  await Storage.setItem(ID_KEY, out.merchant.id);
  return out.merchant;
}

export async function signUp(input: {
  business_name: string;
  phone: string;
  pin: string;
  owner_name: string;
  clabe: string;
  entity: "PERSON" | "BUSINESS";
  tax_id?: string;
}) {
  return keep(await api<{ token: string; merchant: Merchant }>("/v1/merchants/signup", { body: input }));
}

export async function signIn(phone: string, pin: string) {
  return keep(await api<{ token: string; merchant: Merchant }>("/v1/merchants/login", { body: { phone, pin } }));
}

export async function signOut() {
  if (token) await api("/v1/merchant/logout", { headers: headers(), body: {} }).catch(() => {});
  token = null;
  await Storage.deleteItem(KEY);
  await Storage.deleteItem(ID_KEY);
}

/** Id of the signed-in merchant (stable across sign-ins); used to scope per-account UI flags like tours. */
export const merchantId = () => Storage.getItem(ID_KEY);

export async function me() {
  const m = await api<Merchant>("/v1/merchant/me", { headers: headers() });
  await Storage.setItem(ID_KEY, m.id); // sessions created before ids were stored pick it up here
  return m;
}

export const createCharge = (amountCents: number) =>
  api<{ charge: Charge; qr: string; request: string }>("/v1/merchant/charges", { headers: headers(), body: { amount_cents: amountCents } });

export const codiQr = (id: string) => api<{ qr_string: string }>(`/v1/merchant/charges/${id}/codi-qr`, { headers: headers(), body: {} });

export const getCharge = (id: string) => api<Charge>(`/v1/merchant/charges/${id}`, { headers: headers() });

export const redeem = (id: string, payment: string) =>
  api<{ receipt: string; balance_cents: number }>(`/v1/merchant/charges/${id}/redeem`, { headers: headers(), body: { payment } });

export type ActivityItem = {
  id: string;
  type: "charge" | "topup" | "payment";
  amount_cents: number;
  status: string;
  via: "codi" | "wallet" | null;
  who: string | null;
  at: string;
};

export const activity = () =>
  api<{ today: { sales_cents: number; count: number; topups_cents: number }; items: ActivityItem[] }>("/v1/merchant/activity", { headers: headers() });

export type TopupRequest = { id: string; amount_cents: number; customer: string | null; phone: string | null; created_at: string };

export const topupInbox = () => api<{ requests: TopupRequest[] }>("/v1/merchant/topups", { headers: headers() });
export const acceptTopup = (id: string) => api<{ id: string; status: string }>(`/v1/merchant/topups/${id}/accept`, { headers: headers(), body: {} });
export const rejectTopup = (id: string) => api<{ id: string; status: string }>(`/v1/merchant/topups/${id}/reject`, { headers: headers(), body: {} });
