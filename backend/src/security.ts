import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import { K, type Ddb } from "./ddb.js";
import { AppError } from "./errors.js";

/** Cuenta golpes por clave en una ventana fija. 0 = pasa; >0 = segundos que faltan para reintentar. */
export interface Limiter {
  take(key: string, max: number, windowMs: number): number | Promise<number>;
}

/**
 * Contador en memoria. Sirve para desarrollo y pruebas (un solo proceso); en Lambda cada petición
 * puede caer en un proceso distinto, así que ahí se usa `DdbLimiter`.
 */
export class RateLimiter implements Limiter {
  private hits = new Map<string, { n: number; reset: number }>();

  constructor(private now: () => number = Date.now) {}

  /** Counts one hit. Returns 0 when allowed, otherwise the seconds until the window resets. */
  take(key: string, max: number, windowMs: number): number {
    const t = this.now();
    if (this.hits.size > 5000) this.sweep(t);
    const h = this.hits.get(key);
    if (!h || h.reset <= t) {
      this.hits.set(key, { n: 1, reset: t + windowMs });
      return 0;
    }
    h.n += 1;
    return h.n > max ? Math.max(1, Math.ceil((h.reset - t) / 1000)) : 0;
  }

  private sweep(t: number) {
    for (const [k, h] of this.hits) if (h.reset <= t) this.hits.delete(k);
  }
}

/**
 * Mismo contador, pero compartido: un item por clave y ventana, con TTL para que se borre solo.
 * Una escritura por petición, y solo en las rutas de RULES (login, alta, push CoDi).
 */
export class DdbLimiter implements Limiter {
  constructor(private db: Ddb) {}

  async take(key: string, max: number, windowMs: number): Promise<number> {
    const now = Date.now();
    const window = Math.floor(now / windowMs);
    const resetMs = (window + 1) * windowMs;
    const item = await this.db.update<{ n: number }>(
      K.rateLimit(key, window),
      "ADD n :one SET #ttl = :ttl",
      { ":one": 1, ":ttl": Math.ceil(resetMs / 1000) + 60 },
      { names: { "#ttl": "ttl" } },
    );
    const n = Number(item?.n ?? 1);
    return n > max ? Math.max(1, Math.ceil((resetMs - now) / 1000)) : 0;
  }
}

/**
 * Per client IP, only on what is open to anyone and costs something: guessing PINs, creating pey bank
 * accounts, and sending CoDi push notifications to arbitrary phone numbers.
 * Keys are the route pattern, so `/p/<any id>/push` shares one bucket per IP.
 */
const RULES: Record<string, { max: number; windowMs: number }> = {
  "POST /v1/merchants/login": { max: 20, windowMs: 15 * 60_000 },
  "POST /v1/merchants/signup": { max: 5, windowMs: 60 * 60_000 },
  "POST /v1/wallets": { max: 20, windowMs: 60 * 60_000 },
  "POST /p/:id/push": { max: 30, windowMs: 10 * 60_000 },
  "POST /v1/wallets/me/charges/:id/push": { max: 30, windowMs: 10 * 60_000 },
  "POST /v1/wallets/me/topups": { max: 20, windowMs: 10 * 60_000 },
};

/**
 * La IP que cuenta para los límites. `CLIENT_IP_HEADER` solo debe apuntar a un encabezado que el
 * proxy de enfrente *reescriba en cada petición* (en Puente lo pone una función de CloudFront con
 * `event.viewer.ip`), nunca a uno que el cliente pueda mandar: de X-Forwarded-For, por ejemplo, el
 * primer valor lo elige quien llama.
 *
 * Acepta "1.2.3.4", "1.2.3.4:5678", "2001:db8::1" y "[2001:db8::1]:443".
 */
export function clientIp(req: { headers: Record<string, string | string[] | undefined>; ip: string }, cfg: Config): string {
  if (!cfg.CLIENT_IP_HEADER) return req.ip;
  const raw = req.headers[cfg.CLIENT_IP_HEADER];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  if (!value) return req.ip;
  const bracketed = /^\[(.+)\](?::\d+)?$/.exec(value);
  if (bracketed) return bracketed[1]!;
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/.exec(value);
  return v4 ? v4[1]! : value;
}

/** CSP for the server-rendered pay page: its one inline script is allowed by hash, nothing else runs. */
export function pageCsp(script: string): string {
  const hash = createHash("sha256").update(script).digest("base64");
  return [
    "default-src 'none'",
    `script-src 'sha256-${hash}'`,
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function installSecurity(app: FastifyInstance, cfg: Config, limiter: Limiter = new RateLimiter()) {
  if (cfg.RATE_LIMIT) {
    app.addHook("onRequest", async (req, reply) => {
      const rule = RULES[`${req.method} ${req.routeOptions.url}`];
      if (!rule) return;
      const wait = await limiter.take(`${req.method} ${req.routeOptions.url} ${clientIp(req, cfg)}`, rule.max, rule.windowMs);
      if (wait) {
        reply.header("retry-after", String(wait));
        throw new AppError("errors.rate_limited", 429);
      }
    });
  }

  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "no-referrer");
    reply.header("permissions-policy", "camera=(), microphone=(), geolocation=()");
    if (cfg.ENVIRONMENT === "production") reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
    // Balances, charges and sessions must not sit in a shared cache or the browser's back/forward cache.
    if (req.url.startsWith("/v1/") || req.url.startsWith("/p/")) reply.header("cache-control", "no-store");
    return payload;
  });
}
