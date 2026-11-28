import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";

/**
 * API base URL. Default comes from app.json `extra.apiUrl`; it can be changed in the app
 * (a phone on Wi-Fi needs your laptop's LAN IP, e.g. http://192.168.1.20:8000, not localhost).
 */
const API_KEY = "puente.api_url";
let cached: string | null = null;

export async function apiUrl() {
  if (cached) return cached;
  cached = (await SecureStore.getItemAsync(API_KEY)) ?? ((Constants.expoConfig?.extra?.apiUrl as string) || "http://localhost:8000");
  return cached;
}

export async function setApiUrl(url: string) {
  cached = url.replace(/\/+$/, "");
  await SecureStore.setItemAsync(API_KEY, cached);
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
      headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError("errors.network", 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: { code: string; params?: Record<string, unknown> } };
  if (!res.ok) throw new ApiError(data.error?.code ?? "errors.internal", res.status, data.error?.params);
  return data as T;
}
