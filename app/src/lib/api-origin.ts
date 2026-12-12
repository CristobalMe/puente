/**
 * Which server URLs the app accepts from places someone else can influence: the `?api=` link on web
 * and whatever was saved earlier. Pure (no React Native) so `npm test` covers it.
 *
 * Why: a crafted link `…/?api=https://evil.example` would otherwise make the app send the phone and PIN
 * (and a signed wallet header) to the attacker, and remember it. The default server is set when the app is
 * built (app.config.js) and is trusted; everything else must pass here.
 *
 * - development: any plain http(s) origin (localhost, LAN IP, ngrok), as before.
 * - production: only https origins listed in EXPO_PUBLIC_ALLOWED_API_ORIGINS (comma separated, build time).
 */
export type OriginPolicy = { dev: boolean; allowed: string[] };

/** `https://host:port` only: no path, query, fragment or credentials. Returns the normalized origin. */
export function toOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password || u.search || u.hash || u.pathname !== "/") return null;
  return u.origin;
}

/** The build-time allow-list: valid https origins only; anything else in it is dropped. */
export function parseAllowed(csv: string | undefined): string[] {
  return (csv ?? "")
    .split(",")
    .map(toOrigin)
    .filter((o): o is string => !!o && o.startsWith("https://"));
}

/** The normalized origin if `raw` may be used as the API server, otherwise null. */
export function acceptServer(raw: string | null | undefined, policy: OriginPolicy): string | null {
  const origin = toOrigin(raw);
  if (!origin) return null;
  if (policy.dev) return origin;
  return policy.allowed.includes(origin) ? origin : null;
}
