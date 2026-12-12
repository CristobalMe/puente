/** No database: the limiter and headers are exercised on a bare Fastify instance. */
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { installErrorHandlers } from "../src/errors.js";
import { clientIp, installSecurity, pageCsp, RateLimiter } from "../src/security.js";

describe("RateLimiter", () => {
  it("allows up to max per window, then reports seconds to wait, then resets", () => {
    let now = 1_000_000;
    const l = new RateLimiter(() => now);
    for (let i = 0; i < 3; i++) expect(l.take("k", 3, 60_000)).toBe(0);
    expect(l.take("k", 3, 60_000)).toBe(60);
    now += 30_000;
    expect(l.take("k", 3, 60_000)).toBe(30);
    now += 30_000;
    expect(l.take("k", 3, 60_000)).toBe(0);
  });

  it("keeps keys apart", () => {
    const l = new RateLimiter(() => 0);
    expect(l.take("a", 1, 1000)).toBe(0);
    expect(l.take("a", 1, 1000)).toBeGreaterThan(0);
    expect(l.take("b", 1, 1000)).toBe(0);
  });
});

describe("installSecurity", () => {
  async function build(env: Record<string, string> = {}) {
    const cfg = loadConfig({ ENVIRONMENT: "development", ...env });
    const app = Fastify();
    installErrorHandlers(app);
    installSecurity(app, cfg);
    app.post("/v1/merchants/login", async () => ({ ok: true }));
    app.get("/v1/thing", async () => ({ ok: true }));
    app.get("/other", async () => ({ ok: true }));
    return app;
  }

  it("rate-limits login per IP and answers 429 with Retry-After", async () => {
    const app = await build();
    for (let i = 0; i < 20; i++) expect((await app.inject({ method: "POST", url: "/v1/merchants/login" })).statusCode).toBe(200);
    const res = await app.inject({ method: "POST", url: "/v1/merchants/login" });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe("errors.rate_limited");
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("does not limit routes without a rule", async () => {
    const app = await build();
    for (let i = 0; i < 100; i++) expect((await app.inject({ url: "/v1/thing" })).statusCode).toBe(200);
  });

  it("RATE_LIMIT=false turns the limiter off", async () => {
    const app = await build({ RATE_LIMIT: "false" });
    for (let i = 0; i < 30; i++) expect((await app.inject({ method: "POST", url: "/v1/merchants/login" })).statusCode).toBe(200);
  });

  it("sets hardening headers, no-store on /v1, and HSTS only in production", async () => {
    const dev = await build();
    const a = await dev.inject({ url: "/v1/thing" });
    expect(a.headers["x-content-type-options"]).toBe("nosniff");
    expect(a.headers["x-frame-options"]).toBe("DENY");
    expect(a.headers["referrer-policy"]).toBe("no-referrer");
    expect(a.headers["cache-control"]).toBe("no-store");
    expect(a.headers["strict-transport-security"]).toBeUndefined();
    expect((await dev.inject({ url: "/other" })).headers["cache-control"]).toBeUndefined();

    const prod = await build({
      ENVIRONMENT: "production",
      PEY_MODE: "live",
      PEY_API_KEY: "sk_test",
      PUBLIC_API_URL: "https://api.example.com",
      SEED_DEMO_DATA: "false",
      CORS_ORIGINS: "https://app.example.com",
    });
    expect((await prod.inject({ url: "/v1/thing" })).headers["strict-transport-security"]).toContain("max-age=");
  });
});

describe("production config", () => {
  const prod = { ENVIRONMENT: "production", PEY_MODE: "live", PEY_API_KEY: "sk_test", PUBLIC_API_URL: "https://api.example.com", SEED_DEMO_DATA: "false" };
  it("refuses wildcard CORS and a disabled rate limiter", () => {
    expect(() => loadConfig({ ...prod, CORS_ORIGINS: "*" })).toThrow(/CORS_ORIGINS/);
    expect(() => loadConfig({ ...prod, CORS_ORIGINS: "https://a.com, *" })).toThrow(/CORS_ORIGINS/);
    expect(() => loadConfig({ ...prod, CORS_ORIGINS: "https://a.com", RATE_LIMIT: "false" })).toThrow(/RATE_LIMIT/);
    expect(() => loadConfig({ ...prod, CORS_ORIGINS: "https://a.com" })).not.toThrow();
  });
});

describe("pageCsp", () => {
  it("allows only the page's own script, by hash, and forbids framing", () => {
    const csp = pageCsp("alert(1)");
    expect(csp).toMatch(/script-src 'sha256-[A-Za-z0-9+/=]+'/);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(pageCsp("alert(2)")).not.toBe(csp);
  });
});

describe("clientIp", () => {
  const cfg = loadConfig({ CLIENT_IP_HEADER: "x-puente-ip" });
  const req = (headers: Record<string, string>) => ({ headers, ip: "203.0.113.9" });

  it("usa el encabezado que reescribe el borde, con o sin puerto, en IPv4 e IPv6", () => {
    expect(clientIp(req({ "x-puente-ip": "198.51.100.4" }), cfg)).toBe("198.51.100.4");
    expect(clientIp(req({ "x-puente-ip": "198.51.100.4:51234" }), cfg)).toBe("198.51.100.4");
    expect(clientIp(req({ "x-puente-ip": "2001:db8::1" }), cfg)).toBe("2001:db8::1");
    expect(clientIp(req({ "x-puente-ip": "[2001:db8::1]:443" }), cfg)).toBe("2001:db8::1");
  });

  it("cae en la IP de la conexión si el encabezado no viene, y lo ignora si no está configurado", () => {
    expect(clientIp(req({}), cfg)).toBe("203.0.113.9");
    expect(clientIp(req({ "x-puente-ip": "198.51.100.4" }), loadConfig({}))).toBe("203.0.113.9");
  });
});
