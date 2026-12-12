import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import { AppError } from "./errors.js";

/**
 * Fixed-window counter in memory. Enough for a single API process (the SSE hub and the poller already
 * assume one); with replicas the counters would move to Postgres or Redis.
 */
export class RateLimiter {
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

export function installSecurity(app: FastifyInstance, cfg: Config, limiter = new RateLimiter()) {
  if (cfg.RATE_LIMIT) {
    app.addHook("onRequest", async (req, reply) => {
      const rule = RULES[`${req.method} ${req.routeOptions.url}`];
      if (!rule) return;
      const wait = limiter.take(`${req.method} ${req.routeOptions.url} ${req.ip}`, rule.max, rule.windowMs);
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
