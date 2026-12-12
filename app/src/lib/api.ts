import Constants from "expo-constants";
import { Platform } from "react-native";
import { acceptServer, parseAllowed, type OriginPolicy } from "./api-origin";
import * as Storage from "./storage";

/**
 * API base URL. The default comes from app.json `extra.apiUrl` (set when the app is built, so trusted).
 * Anything that can come from outside (the `?api=` link, a saved value, the "Cambiar servidor" field)
 * must pass api-origin.ts: any http(s) origin while developing, only the build-time allow-list in production.
 */
const API_KEY = "puente.api_url";
let cached: string | null = null;

const policy: OriginPolicy = { dev: __DEV__, allowed: parseAllowed(process.env.EXPO_PUBLIC_ALLOWED_API_ORIGINS) };
/** Whether the user may point the app at another server (development only). */
export const canChangeServer = policy.dev;

export async function apiUrl() {
  if (cached) return cached;
  // Web: `?api=https://...` (e.g. a shared ngrok link) sets the server once and is remembered. Only
  // origins the policy accepts: otherwise a crafted link could send the phone and PIN to someone else.
  const fromQuery = Platform.OS === "web" ? acceptServer(new URLSearchParams(globalThis.location?.search ?? "").get("api"), policy) : null;
  if (fromQuery) {
    await setApiUrl(fromQuery);
    return cached!;
  }
  const saved = await Storage.getItem(API_KEY);
  const savedOk = acceptServer(saved, policy);
  if (saved && !savedOk) await Storage.deleteItem(API_KEY); // saved before the allow-list existed, or planted
  cached = savedOk ?? ((Constants.expoConfig?.extra?.apiUrl as string) || "http://localhost:8000");
  return cached;
}

/** Saves the server if the policy accepts it (a missing scheme is read as http). Returns whether it did. */
export async function setApiUrl(url: string) {
  const ok = acceptServer(/^[a-z][a-z0-9+.-]*:\/\//i.test(url.trim()) ? url : `http://${url.trim()}`, policy);
  if (!ok) return false;
  cached = ok;
  await Storage.setItem(API_KEY, ok);
  return true;
}

/** Error with the backend's stable code (`errors.*`), translated by `t()`. Same contract as ROSS. */
export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
    public params: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${await apiUrl()}${path}`, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      // Web: the merchant session is an HttpOnly cookie the browser keeps and this code never sees.
      ...(Platform.OS === "web" ? { credentials: "include" as const } : {}),
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(Platform.OS === "web" ? { "x-puente-session": "cookie" } : {}),
        // ngrok's free tier shows an HTML warning page to browsers unless this header is present.
        "ngrok-skip-browser-warning": "1",
        ...init.headers,
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError("errors.network", 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: { code: string; params?: Record<string, unknown> } };
  if (!res.ok) throw new ApiError(data.error?.code ?? "errors.internal", res.status, data.error?.params);
  return data as T;
}
