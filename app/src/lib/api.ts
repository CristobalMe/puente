import Constants from "expo-constants";
import { Platform } from "react-native";
import * as Storage from "./storage";

/**
 * API base URL. Default comes from app.json `extra.apiUrl`; it can be changed in the app
 * (a phone on Wi-Fi needs your laptop's LAN IP, e.g. http://192.168.1.20:8000, not localhost).
 */
const API_KEY = "puente.api_url";
let cached: string | null = null;

export async function apiUrl() {
  if (cached) return cached;
  // Web: `?api=https://...` (e.g. a shared ngrok link) sets the server once and is remembered.
  // Trusted by design, not just regex-shape: anyone who can get a user to open a crafted link
  // can point the app at a server of their choosing. Fine for this dev/demo flow (no secrets
  // live only client-side; the backend still owns auth), but don't reuse this pattern once the
  // app carries real credentials without adding an origin allow-list.
  const fromQuery = Platform.OS === "web" ? new URLSearchParams(globalThis.location?.search ?? "").get("api") : null;
  if (fromQuery && /^https?:\/\/[\w.:-]+\/?$/.test(fromQuery)) {
    await setApiUrl(fromQuery);
    return cached!;
  }
  cached = (await Storage.getItem(API_KEY)) ?? ((Constants.expoConfig?.extra?.apiUrl as string) || "http://localhost:8000");
  return cached;
}

export async function setApiUrl(url: string) {
  cached = url.replace(/\/+$/, "");
  await Storage.setItem(API_KEY, cached);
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
