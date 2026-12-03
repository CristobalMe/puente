/**
 * End-to-end flows against a real Postgres (TEST_DATABASE_URL). Covers both designed paths:
 *   A) both online   -> CoDi through pey (sandbox) -> webhook -> charge paid
 *   B) client offline -> signed wallet payment -> merchant redeems online -> balance debited
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createPool, type Db } from "../src/db.js";
import { hmacHex } from "../src/pey/client.js";
import { migrate } from "../scripts/migrate.js";
import { DEMO_MERCHANTS, seed } from "../scripts/seed.js";
import { verifyIssuerJws, WalletSim } from "./wallet-sim.js";

const url = process.env.TEST_DATABASE_URL ?? "postgres://puente:puente@localhost:5432/puente_test";
const cfg = loadConfig({ ENVIRONMENT: "test", DATABASE_URL: url, PEY_WEBHOOK_SECRET: "test-secret", PUBLIC_API_URL: "http://test" });
const merchant = DEMO_MERCHANTS[0]!;
const otherMerchant = DEMO_MERCHANTS[1]!;
const auth = { authorization: `Bearer ${merchant.apiKey}` };

let app: FastifyInstance;
let db: Db;
let jwk: { x: string; y: string };

beforeAll(async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await admin.end();
  await migrate(url, () => {});
  await seed(url, () => {});
  db = createPool(url);
  ({ app } = await buildApp(cfg, db));
  jwk = (await app.inject({ url: "/v1/issuer/jwks" })).json().keys[0];
});

afterAll(async () => {
  await app.close();
  await db.end();
});

beforeEach(async () => {
  await db.query("TRUNCATE ledger_entries, wallet_payments, payment_requests, charges, wallet_balances, wallets, webhook_events CASCADE");
});

async function newCharge(amount = 4500) {
  const res = await app.inject({ method: "POST", url: "/v1/merchant/charges", headers: auth, payload: { amount_cents: amount } });
  expect(res.statusCode).toBe(201);
  return res.json() as { charge: { id: string; status: string }; request: string; qr: string };
}

async function bankApproves(payUrl: string) {
  const ref = payUrl.split("/").pop()!;
  const res = await app.inject({ method: "POST", url: `/sandbox/codi/${ref}/approve` });
  expect(res.statusCode).toBe(200);
}

async function newWalletWithBalance(cents: number) {
  const w = new WalletSim();
  w.id = (await app.inject({ method: "POST", url: "/v1/wallets", payload: { public_key: w.publicKeyB64 } })).json().id;
  const topup = await app.inject({
    method: "POST",
    url: "/v1/wallets/me/topups",
    headers: { "x-wallet-auth": w.auth() },
    payload: { merchant_slug: merchant.slug, amount_cents: cents },
  });
  expect(topup.statusCode).toBe(201);
  await bankApproves(topup.json().pay_url);
  return w;
}

const redeem = (chargeId: string, payment: string) =>
  app.inject({ method: "POST", url: `/v1/merchant/charges/${chargeId}/redeem`, headers: auth, payload: { payment } });

describe("step 0 · one QR for both paths", () => {
  it("QR = pay page URL + issuer-signed request in the fragment, verifiable offline", async () => {
    const { qr, charge } = await newCharge(4500);
    const [path, fragment] = qr.split("#");
    expect(path).toBe(`http://test/p/${charge.id}`);
    const { ok, payload } = verifyIssuerJws(fragment!, jwk);
    expect(ok).toBe(true);
    expect(payload).toMatchObject({ cid: charge.id, amt: 4500, mname: merchant.name });
  });

  it("behind a tunnel, QR and bank links use the origin the caller came through", async () => {
    const fwd = { ...auth, "x-forwarded-host": "abc.ngrok-free.app", "x-forwarded-proto": "https" };
    const res = await app.inject({ method: "POST", url: "/v1/merchant/charges", headers: fwd, payload: { amount_cents: 100 } });
    const { qr, charge } = res.json();
    expect(qr.startsWith(`https://abc.ngrok-free.app/p/${charge.id}#`)).toBe(true);
    const codi = await app.inject({
      method: "POST",
      url: `/p/${charge.id}/codi`,
      headers: { "x-forwarded-host": "abc.ngrok-free.app", "x-forwarded-proto": "https" },
      payload: {},
    });
    expect(codi.json().pay_url.startsWith("https://abc.ngrok-free.app/sandbox/codi/")).toBe(true);
  });

  it("answers CORS preflights for the Expo web build", async () => {
    const res = await app.inject({
      method: "OPTIONS",
      url: "/v1/merchant/charges",
      headers: { origin: "http://localhost:8082", "access-control-request-method": "POST" },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers["access-control-allow-headers"]).toContain("x-wallet-auth");
  });

  it("rejects merchants without a valid API key", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/merchant/charges", headers: { authorization: "Bearer nope" }, payload: { amount_cents: 1 } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("errors.unauthorized");
  });
});

describe("path A · both online (CoDi)", () => {
  it("pay page -> CoDi request -> bank approves -> webhook -> charge paid", async () => {
    const { charge } = await newCharge(4500);
    expect((await app.inject({ url: `/p/${charge.id}` })).statusCode).toBe(200);
    const codi = (await app.inject({ method: "POST", url: `/p/${charge.id}/codi`, payload: {} })).json();
    await bankApproves(codi.pay_url);
    const status = (await app.inject({ url: `/v1/merchant/charges/${charge.id}`, headers: auth })).json();
    expect(status).toMatchObject({ status: "paid", paid_via: "codi" });
  });

  it("webhook with a bad signature is refused; duplicates are ignored", async () => {
    const { charge } = await newCharge(100);
    const codi = (await app.inject({ method: "POST", url: `/p/${charge.id}/codi`, payload: {} })).json();
    const ref = codi.pay_url.split("/").pop();
    const body = JSON.stringify({ id: "evt_1", data: { id: ref, status: "paid" } });
    const bad = await app.inject({ method: "POST", url: "/v1/webhooks/pey", headers: { "content-type": "application/json", "x-pey-signature": "00" }, payload: body });
    expect(bad.statusCode).toBe(401);
    const headers = { "content-type": "application/json", "x-pey-signature": hmacHex("test-secret", body) };
    expect((await app.inject({ method: "POST", url: "/v1/webhooks/pey", headers, payload: body })).json().outcome).toBe("charge_paid");
    expect((await app.inject({ method: "POST", url: "/v1/webhooks/pey", headers, payload: body })).json().outcome).toBe("duplicate");
  });
});

describe("path B · client offline, merchant online (prepaid balance)", () => {
  it("top-up via CoDi credits the balance at that merchant only", async () => {
    const w = await newWalletWithBalance(20000);
    const res = await app.inject({ url: "/v1/wallets/me/balances", headers: { "x-wallet-auth": w.auth() } });
    expect(res.json().balances).toEqual([expect.objectContaining({ merchant_slug: merchant.slug, balance_cents: 20000 })]);
  });

  it("signed payment is redeemed, balance debited and a verifiable receipt returned", async () => {
    const w = await newWalletWithBalance(20000);
    const { request, charge } = await newCharge(4500);
    const req = verifyIssuerJws(request, jwk).payload; // what the phone reads from the QR, offline
    const res = await redeem(charge.id, w.pay(req));
    expect(res.statusCode).toBe(200);
    expect(res.json().balance_cents).toBe(15500);
    const rcpt = verifyIssuerJws(res.json().receipt, jwk);
    expect(rcpt.ok).toBe(true);
    expect(rcpt.payload).toMatchObject({ cid: charge.id, amt: 4500, bal: 15500 });
  });

  it("the same payment can't be redeemed twice", async () => {
    const w = await newWalletWithBalance(20000);
    const { request, charge } = await newCharge(4500);
    const payment = w.pay(verifyIssuerJws(request, jwk).payload);
    expect((await redeem(charge.id, payment)).statusCode).toBe(200);
    const again = await redeem(charge.id, payment);
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("errors.charge_not_pending");
  });

  it("a reused counter is refused even on a different charge", async () => {
    const w = await newWalletWithBalance(20000);
    const c1 = await newCharge(1000);
    const c2 = await newCharge(1000);
    expect((await redeem(c1.charge.id, w.pay(verifyIssuerJws(c1.request, jwk).payload))).statusCode).toBe(200);
    w.counter -= 1; // tampered app replays its counter
    const res = await redeem(c2.charge.id, w.pay(verifyIssuerJws(c2.request, jwk).payload));
    expect(res.json().error.code).toBe("errors.counter_reused");
  });

  it("insufficient balance, wrong amount and another merchant's charge are refused", async () => {
    const w = await newWalletWithBalance(1000);
    const big = await newCharge(5000);
    expect((await redeem(big.charge.id, w.pay(verifyIssuerJws(big.request, jwk).payload))).json().error.code).toBe("errors.insufficient_balance");

    const c = await newCharge(500);
    const req = verifyIssuerJws(c.request, jwk).payload;
    expect((await redeem(c.charge.id, w.pay({ ...req, amt: 1 }))).json().error.code).toBe("errors.payment_mismatch");

    const otherAuth = { authorization: `Bearer ${otherMerchant.apiKey}` };
    const res = await app.inject({ method: "POST", url: `/v1/merchant/charges/${c.charge.id}/redeem`, headers: otherAuth, payload: { payment: w.pay(req) } });
    expect(res.statusCode).toBe(404);
  });

  it("if CoDi lands after the wallet already paid, the CoDi payment is flagged for refund", async () => {
    const w = await newWalletWithBalance(20000);
    const { request, charge } = await newCharge(4500);
    const codi = (await app.inject({ method: "POST", url: `/p/${charge.id}/codi`, payload: {} })).json();
    expect((await redeem(charge.id, w.pay(verifyIssuerJws(request, jwk).payload))).statusCode).toBe(200);
    await bankApproves(codi.pay_url);
    const pr = (await db.query("SELECT status FROM payment_requests WHERE id = $1", [codi.payment_request_id])).rows[0];
    expect(pr.status).toBe("needs_refund");
  });
});
