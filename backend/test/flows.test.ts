/**
 * End-to-end flows against a real Postgres (TEST_DATABASE_URL), pey in sandbox mode:
 *   onboarding: merchant signs up with phone + PIN + CLABE (no API keys)
 *   A) both online    -> CoDi push / QR -> bank approves -> charge paid
 *   B) client offline -> signed wallet payment -> merchant redeems online -> balance debited
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { ScanCommand } from "@aws-sdk/lib-dynamodb";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createDdb, K, type Ddb, type Item } from "../src/ddb.js";
import { DdbLimiter } from "../src/security.js";
import { createPey, signStandardWebhook } from "../src/pey/client.js";
import { PeyError } from "../src/pey/types.js";
import { createTable } from "../scripts/table.js";
import { DEMO_MERCHANTS, DEMO_PIN, seed } from "../scripts/seed.js";
import { verifyIssuerJws, WalletSim } from "./wallet-sim.js";

const endpoint = process.env.TEST_DDB_ENDPOINT ?? process.env.DDB_ENDPOINT ?? "http://localhost:8001";
const table = process.env.TEST_TABLE_NAME ?? "puente_test";
const SECRET = `whsec_${Buffer.from("test-secret-test-secret-32bytes!").toString("base64")}`;
const cfg = loadConfig({ ENVIRONMENT: "test", TABLE_NAME: table, DDB_ENDPOINT: endpoint, PEY_WEBHOOK_SECRET: SECRET, PUBLIC_API_URL: "http://test", RATE_LIMIT: "false" });
const demo = DEMO_MERCHANTS[0]!;

let app: FastifyInstance;
let db: Ddb;

/** Todos los items del tablero (DynamoDB Local, tabla chica: un Scan es lo más claro). */
async function scanAll(): Promise<Item[]> {
  const out: Item[] = [];
  let last: Item | undefined;
  do {
    const r = await db.doc.send(new ScanCommand({ TableName: table, ExclusiveStartKey: last }));
    out.push(...((r.Items ?? []) as Item[]));
    last = r.LastEvaluatedKey;
  } while (last);
  return out;
}

/** El equivalente del TRUNCATE de antes: se van los datos de prueba, se quedan comercios y llave. */
const TRANSIENT = ["WALLET#", "WKEY#", "CHARGE#", "PR#", "PREF#", "PTX#", "TOPUP#", "PINFAIL#", "RL#"];
async function clearData() {
  for (const item of await scanAll()) {
    if (TRANSIENT.some((p) => String(item.PK).startsWith(p))) await db.delete({ PK: item.PK, SK: item.SK });
  }
}

async function paymentRequests(purpose?: "charge" | "topup") {
  return (await scanAll()).filter((i) => String(i.PK).startsWith("PR#") && (!purpose || i.purpose === purpose));
}

/** Mueve `last_used_at` de todas las sesiones, para probar la caducidad sin esperar 31 días. */
async function ageSessions(ms: number) {
  for (const item of await scanAll()) {
    if (!String(item.PK).startsWith("SESSION#")) continue;
    await db.update({ PK: item.PK, SK: item.SK }, "SET last_used_at = :at", { ":at": new Date(Date.now() - ms).toISOString() });
  }
}
let jwk: { x: string; y: string };
let auth: Record<string, string>;
let otherAuth: Record<string, string>;

async function loginAs(phone: string) {
  const res = await app.inject({ method: "POST", url: "/v1/merchants/login", payload: { phone, pin: DEMO_PIN } });
  expect(res.statusCode).toBe(200);
  return { authorization: `Bearer ${res.json().token}` };
}

beforeAll(async () => {
  await createTable(table, endpoint, { reset: true }, () => {});
  db = createDdb(table, endpoint);
  await seed(db, () => {});
  ({ app } = await buildApp(cfg, db, { noPoller: true }));
  jwk = (await app.inject({ url: "/v1/issuer/jwks" })).json().keys[0];
  auth = await loginAs(demo.phone);
  otherAuth = await loginAs(DEMO_MERCHANTS[1]!.phone);
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await clearData();
});

async function newCharge(amount = 4500, headers = auth) {
  const res = await app.inject({ method: "POST", url: "/v1/merchant/charges", headers, payload: { amount_cents: amount } });
  expect(res.statusCode).toBe(201);
  return res.json() as { charge: { id: string; status: string }; request: string; qr: string };
}

async function bankApproves(sandboxUrl: string) {
  const ref = sandboxUrl.split("/").pop()!;
  expect((await app.inject({ method: "POST", url: `/sandbox/codi/${ref}/approve` })).statusCode).toBe(200);
}

async function newWallet(phone = "5512345678") {
  const w = new WalletSim();
  w.id = (await app.inject({ method: "POST", url: "/v1/wallets", payload: { public_key: w.publicKeyB64, phone } })).json().id;
  return w;
}

async function requestTopup(w: WalletSim, cents: number, slug = demo.slug) {
  const res = await app.inject({
    method: "POST",
    url: "/v1/wallets/me/topups",
    headers: { "x-wallet-auth": w.auth() },
    payload: { merchant_slug: slug, amount_cents: cents },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; status: string };
}

const topupStatus = async (w: WalletSim, id: string) =>
  (await app.inject({ url: `/v1/wallets/me/topups/${id}`, headers: { "x-wallet-auth": w.auth() } })).json() as {
    status: string;
    sandbox_url: string | null;
  };

async function newWalletWithBalance(cents: number) {
  const w = await newWallet();
  const t = await requestTopup(w, cents);
  expect((await app.inject({ method: "POST", url: `/v1/merchant/topups/${t.id}/accept`, headers: auth })).statusCode).toBe(200);
  await bankApproves((await topupStatus(w, t.id)).sandbox_url!);
  return w;
}

const redeem = (chargeId: string, payment: string, headers = auth) =>
  app.inject({ method: "POST", url: `/v1/merchant/charges/${chargeId}/redeem`, headers, payload: { payment } });

describe("onboarding · merchants without API keys", () => {
  const signup = {
    business_name: "Purificadora El Manantial",
    phone: "55 9876 5432",
    pin: "2580",
    owner_name: "Juan Pérez",
    clabe: "002010077777777771",
    entity: "PERSON",
  };

  it("signs up with phone + PIN + CLABE and can charge right away", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/merchants/signup", payload: signup });
    expect(res.statusCode).toBe(201);
    const { token, merchant } = res.json();
    expect(merchant).toMatchObject({ name: signup.business_name, phone: "5598765432", clabe_last4: "7771", can_charge: true });
    await newCharge(1000, { authorization: `Bearer ${token}` });
  });

  it("rejects a CLABE with a bad check digit, a taken phone and a wrong PIN", async () => {
    const bad = await app.inject({ method: "POST", url: "/v1/merchants/signup", payload: { ...signup, phone: "5500001111", clabe: "002010077777777772" } });
    expect(bad.json().error.code).toBe("errors.clabe_invalid");
    const taken = await app.inject({ method: "POST", url: "/v1/merchants/signup", payload: { ...signup, phone: demo.phone } });
    expect(taken.json().error.code).toBe("errors.phone_taken");
    const wrong = await app.inject({ method: "POST", url: "/v1/merchants/login", payload: { phone: demo.phone, pin: "0000" } });
    expect(wrong.statusCode).toBe(401);
  });

  it("refuses requests without a session", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/merchant/charges", headers: { authorization: "Bearer nope" }, payload: { amount_cents: 1 } });
    expect(res.statusCode).toBe(401);
  });

  it("answers an unknown phone exactly like a wrong PIN", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/merchants/login", payload: { phone: "5588887777", pin: "1234" } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("errors.login_failed");
  });

  it("stops honoring a session idle for longer than SESSION_TTL_DAYS", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/merchants/login", payload: { phone: DEMO_MERCHANTS[1]!.phone, pin: DEMO_PIN } });
    const headers = { authorization: `Bearer ${res.json().token}` };
    expect((await app.inject({ url: "/v1/merchant/me", headers })).statusCode).toBe(200);
    await ageSessions(31 * 86_400_000);
    expect((await app.inject({ url: "/v1/merchant/me", headers })).statusCode).toBe(401);
    // Put everything back for the tests that follow.
    await ageSessions(0);
    auth = await loginAs(demo.phone);
    otherAuth = await loginAs(DEMO_MERCHANTS[1]!.phone);
  });
});

describe("step 0 · one QR for both paths", () => {
  it("QR = pay page URL + issuer-signed request in the fragment, verifiable offline", async () => {
    const { qr, charge } = await newCharge(4500);
    const [path, fragment] = qr.split("#");
    expect(path).toBe(`http://test/p/${charge.id}`);
    const { ok, payload } = verifyIssuerJws(fragment!, jwk);
    expect(ok).toBe(true);
    expect(payload).toMatchObject({ cid: charge.id, amt: 4500, mname: demo.name });
  });

  it("behind a tunnel, QR and bank links use the origin the caller came through", async () => {
    const fwd = { "x-forwarded-host": "abc.ngrok-free.app", "x-forwarded-proto": "https" };
    const { qr, charge } = (await app.inject({ method: "POST", url: "/v1/merchant/charges", headers: { ...auth, ...fwd }, payload: { amount_cents: 100 } })).json();
    expect(qr.startsWith(`https://abc.ngrok-free.app/p/${charge.id}#`)).toBe(true);
    const push = await app.inject({ method: "POST", url: `/p/${charge.id}/push`, headers: fwd, payload: { phone: "5512345678" } });
    expect(push.json().sandbox_url.startsWith("https://abc.ngrok-free.app/sandbox/codi/")).toBe(true);
  });

  it("answers CORS preflights for the Expo web build", async () => {
    const res = await app.inject({
      method: "OPTIONS",
      url: "/v1/merchant/charges",
      headers: { origin: "http://localhost:8082", "access-control-request-method": "POST" },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers["access-control-allow-headers"]).toContain("x-wallet-auth");
    expect(res.headers["access-control-allow-headers"]).toContain("x-puente-csrf");
    // The session cookie needs the exact origin and credentials, never "*".
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:8082");
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });
});

describe("pey rejects the push", () => {
  /** The sandbox bank, except that creating a push fails the way pey does for a phone without CoDi. */
  async function appWhere(createPush: () => Promise<never>) {
    const real = createPey(cfg);
    const pey = new Proxy(real, { get: (t, k) => (k === "createPush" ? createPush : Reflect.get(t, k, t) instanceof Function ? (Reflect.get(t, k, t) as Function).bind(t) : Reflect.get(t, k, t)) });
    return (await buildApp(cfg, db, { pey, noPoller: true })).app;
  }
  const push = async (a: FastifyInstance) => {
    const { charge } = (await app.inject({ method: "POST", url: "/v1/merchant/charges", headers: auth, payload: { amount_cents: 100 } })).json();
    return a.inject({ method: "POST", url: `/p/${charge.id}/push`, payload: { phone: "5512345678" } });
  };

  it("a phone without CoDi gets its own, actionable error code", async () => {
    const a = await appWhere(async () => {
      throw new PeyError(400, "CREATE_CODI_PN_ERROR", "El teléfono no está registrado en Banxico.");
    });
    const res = await push(a);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("errors.codi_not_registered");
    await a.close();
  });

  it("any other 400 from pey keeps the generic code", async () => {
    const a = await appWhere(async () => {
      throw new PeyError(400, "INVALID_AMOUNT", "Monto inválido");
    });
    expect((await push(a)).json().error.code).toBe("errors.pey_rejected");
    await a.close();
  });
});

describe("browser sessions · HttpOnly cookie", () => {
  const web = { "x-puente-session": "cookie" };
  const csrf = { "x-puente-csrf": "1" };
  let cookie = "";

  it("login sets an HttpOnly SameSite cookie and keeps the token out of the body", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/merchants/login", headers: web, payload: { phone: demo.phone, pin: DEMO_PIN } });
    expect(res.statusCode).toBe(200);
    expect(res.json().token).toBeUndefined();
    expect(res.json().merchant.name).toBeTruthy();
    const set = String(res.headers["set-cookie"]);
    expect(set).toMatch(/^puente_session=[\w-]{20,};/);
    expect(set).toContain("HttpOnly");
    expect(set).toContain("SameSite=Lax");
    expect(set).toContain("Path=/");
    expect(set).not.toContain("Secure"); // plain http in tests
    cookie = set.split(";")[0]!;
  });

  it("native clients still get the token in the body and no cookie", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/merchants/login", payload: { phone: demo.phone, pin: DEMO_PIN } });
    expect(res.json().token).toBeTruthy();
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("reads work with the cookie alone", async () => {
    const res = await app.inject({ url: "/v1/merchant/me", headers: { cookie } });
    expect(res.statusCode).toBe(200);
  });

  it("writes with the cookie need the CSRF header", async () => {
    const payload = { amount_cents: 100 };
    const no = await app.inject({ method: "POST", url: "/v1/merchant/charges", headers: { cookie }, payload });
    expect(no.statusCode).toBe(403);
    expect(no.json().error.code).toBe("errors.csrf");
    const yes = await app.inject({ method: "POST", url: "/v1/merchant/charges", headers: { cookie, ...csrf }, payload });
    expect(yes.statusCode).toBe(201);
    // A Bearer token is not ambient, so it needs no CSRF header.
    const bearer = await app.inject({ method: "POST", url: "/v1/merchant/charges", headers: auth, payload });
    expect(bearer.statusCode).toBe(201);
  });

  it("a forged cookie is rejected", async () => {
    const res = await app.inject({ url: "/v1/merchant/me", headers: { cookie: "puente_session=not-a-real-token" } });
    expect(res.statusCode).toBe(401);
  });

  it("logout revokes the session and clears the cookie", async () => {
    const out = await app.inject({ method: "POST", url: "/v1/merchant/logout", headers: { cookie, ...csrf }, payload: {} });
    expect(out.statusCode).toBe(200);
    expect(String(out.headers["set-cookie"])).toContain("Max-Age=0");
    expect((await app.inject({ url: "/v1/merchant/me", headers: { cookie } })).statusCode).toBe(401);
  });
});

describe("path A · both online (CoDi)", () => {
  it("pay page -> CoDi push to the customer's phone -> bank approves -> charge paid", async () => {
    const { charge } = await newCharge(4500);
    expect((await app.inject({ url: `/p/${charge.id}` })).statusCode).toBe(200);
    const push = (await app.inject({ method: "POST", url: `/p/${charge.id}/push`, payload: { phone: "55 1234 5678" } })).json();
    await bankApproves(push.sandbox_url);
    const status = (await app.inject({ url: `/v1/merchant/charges/${charge.id}`, headers: auth })).json();
    expect(status).toMatchObject({ status: "paid", paid_via: "codi" });
  });

  it("merchant can show a real CoDi QR (reused while pending)", async () => {
    const { charge } = await newCharge(4500);
    const a = (await app.inject({ method: "POST", url: `/v1/merchant/charges/${charge.id}/codi-qr`, headers: auth })).json();
    const b = (await app.inject({ method: "POST", url: `/v1/merchant/charges/${charge.id}/codi-qr`, headers: auth })).json();
    expect(a.qr_string).toBe(b.qr_string);
    await bankApproves(a.qr_string);
    expect((await app.inject({ url: `/p/${charge.id}/status` })).json().status).toBe("paid");
  });

  it("pey webhook (Standard Webhooks) settles once; bad signatures are refused", async () => {
    const { charge } = await newCharge(100);
    const qr = (await app.inject({ method: "POST", url: `/v1/merchant/charges/${charge.id}/codi-qr`, headers: auth })).json();
    const body = JSON.stringify({
      type: "codi.qr.payment_received",
      transactionId: "01TX0000000000000000000001",
      amount: 1,
      codiQrId: "x",
      metadata: { externalMetadata: { pr: qr.payment_request_id } },
    });
    const ts = Math.floor(Date.now() / 1000);
    const headers = { "content-type": "application/json", "webhook-id": "msg_1", "webhook-timestamp": String(ts) };
    const bad = await app.inject({ method: "POST", url: "/v1/webhooks/pey", headers: { ...headers, "webhook-signature": "v1,AAAA" }, payload: body });
    expect(bad.statusCode).toBe(401);
    const good = { ...headers, "webhook-signature": signStandardWebhook(SECRET, "msg_1", ts, body) };
    expect((await app.inject({ method: "POST", url: "/v1/webhooks/pey", headers: good, payload: body })).json().outcome).toBe("charge_paid");
    expect((await app.inject({ method: "POST", url: "/v1/webhooks/pey", headers: good, payload: body })).json().outcome).toBe("already_settled");
  });
});

describe("top-ups need the merchant's OK", () => {
  it("nothing is charged until the merchant accepts; then the push goes out and the balance lands", async () => {
    const w = await newWallet();
    const t = await requestTopup(w, 15000);
    expect(t.status).toBe("awaiting_merchant");
    expect(await paymentRequests()).toEqual([]);

    const inbox = (await app.inject({ url: "/v1/merchant/topups", headers: auth })).json().requests;
    expect(inbox).toEqual([expect.objectContaining({ id: t.id, amount_cents: 15000, phone: "··· 5678" })]);
    expect((await app.inject({ url: "/v1/merchant/topups", headers: otherAuth })).json().requests).toEqual([]);
    expect((await app.inject({ method: "POST", url: `/v1/merchant/topups/${t.id}/accept`, headers: otherAuth })).statusCode).toBe(404);

    expect((await app.inject({ method: "POST", url: `/v1/merchant/topups/${t.id}/accept`, headers: auth })).statusCode).toBe(200);
    const accepted = await topupStatus(w, t.id);
    expect(accepted.status).toBe("approved");
    await bankApproves(accepted.sandbox_url!);
    expect((await topupStatus(w, t.id)).status).toBe("paid");
    const bal = (await app.inject({ url: "/v1/wallets/me/balances", headers: { "x-wallet-auth": w.auth() } })).json().balances;
    expect(bal).toEqual([expect.objectContaining({ balance_cents: 15000 })]);
  });

  it("the merchant can reject, the customer can cancel, and a decided request can't be decided again", async () => {
    const w = await newWallet();
    const t1 = await requestTopup(w, 5000);
    expect((await app.inject({ method: "POST", url: `/v1/merchant/topups/${t1.id}/reject`, headers: auth })).statusCode).toBe(200);
    expect((await topupStatus(w, t1.id)).status).toBe("rejected");
    const again = await app.inject({ method: "POST", url: `/v1/merchant/topups/${t1.id}/accept`, headers: auth });
    expect(again.json().error.code).toBe("errors.topup_not_pending");

    const t2 = await requestTopup(w, 5000);
    const cancel = await app.inject({ method: "POST", url: `/v1/wallets/me/topups/${t2.id}/cancel`, headers: { "x-wallet-auth": w.auth() } });
    expect(cancel.statusCode).toBe(200);
    expect((await app.inject({ url: "/v1/merchant/topups", headers: auth })).json().requests).toEqual([]);
    expect(await paymentRequests()).toEqual([]);
  });
});

describe("history for both sides", () => {
  it("merchant sees charges and top-ups with today's total; the customer sees payments and top-ups", async () => {
    const w = await newWalletWithBalance(20000);
    const { request, charge } = await newCharge(4500);
    expect((await redeem(charge.id, w.pay(verifyIssuerJws(request, jwk).payload))).statusCode).toBe(200);
    const viaBank = await newCharge(3000);
    const push = await app.inject({ method: "POST", url: `/v1/wallets/me/charges/${viaBank.charge.id}/push`, headers: { "x-wallet-auth": w.auth() } });
    await bankApproves(push.json().sandbox_url);

    const m = (await app.inject({ url: "/v1/merchant/activity", headers: auth })).json();
    expect(m.today).toEqual({ sales_cents: 7500, count: 2, topups_cents: 20000 });
    expect(m.items.map((i: { type: string; amount_cents: number; via: string }) => [i.type, i.amount_cents, i.via])).toEqual([
      ["charge", 3000, "codi"],
      ["charge", 4500, "wallet"],
      ["topup", 20000, "codi"],
    ]);
    expect((await app.inject({ url: "/v1/merchant/activity", headers: otherAuth })).json().items).toEqual([]);

    const c = (await app.inject({ url: "/v1/wallets/me/activity", headers: { "x-wallet-auth": w.auth() } })).json();
    expect(c.items.map((i: { type: string; amount_cents: number; who: string }) => [i.type, i.amount_cents, i.who])).toEqual([
      ["payment", 3000, demo.name],
      ["payment", 4500, demo.name],
      ["topup", 20000, demo.name],
    ]);
  });
});

describe("path B · client offline, merchant online (prepaid balance)", () => {
  it("top-up via CoDi push credits the balance at that merchant only", async () => {
    const w = await newWalletWithBalance(20000);
    const res = await app.inject({ url: "/v1/wallets/me/balances", headers: { "x-wallet-auth": w.auth() } });
    expect(res.json().balances).toEqual([expect.objectContaining({ merchant_slug: demo.slug, balance_cents: 20000 })]);
  });

  it("signed payment is redeemed, balance debited and a verifiable receipt returned", async () => {
    const w = await newWalletWithBalance(20000);
    const { request, charge } = await newCharge(4500);
    const req = verifyIssuerJws(request, jwk).payload;
    const res = await redeem(charge.id, w.pay(req));
    expect(res.statusCode).toBe(200);
    expect(res.json().balance_cents).toBe(15500);
    const rcpt = verifyIssuerJws(res.json().receipt, jwk);
    expect(rcpt.ok).toBe(true);
    expect(rcpt.payload).toMatchObject({ cid: charge.id, amt: 4500, bal: 15500 });
  });

  it("the same payment can't be redeemed twice; a reused counter is refused", async () => {
    const w = await newWalletWithBalance(20000);
    const c1 = await newCharge(1000);
    const payment = w.pay(verifyIssuerJws(c1.request, jwk).payload);
    expect((await redeem(c1.charge.id, payment)).statusCode).toBe(200);
    expect((await redeem(c1.charge.id, payment)).json().error.code).toBe("errors.charge_not_pending");
    const c2 = await newCharge(1000);
    w.counter -= 1;
    expect((await redeem(c2.charge.id, w.pay(verifyIssuerJws(c2.request, jwk).payload))).json().error.code).toBe("errors.counter_reused");
  });

  it("insufficient balance, wrong amount and another merchant's charge are refused", async () => {
    const w = await newWalletWithBalance(1000);
    const big = await newCharge(5000);
    expect((await redeem(big.charge.id, w.pay(verifyIssuerJws(big.request, jwk).payload))).json().error.code).toBe("errors.insufficient_balance");
    const c = await newCharge(500);
    const req = verifyIssuerJws(c.request, jwk).payload;
    expect((await redeem(c.charge.id, w.pay({ ...req, amt: 1 }))).json().error.code).toBe("errors.payment_mismatch");
    expect((await redeem(c.charge.id, w.pay(req), otherAuth)).statusCode).toBe(404);
  });

  it("if CoDi lands after the wallet already paid, the CoDi payment is flagged for refund", async () => {
    const w = await newWalletWithBalance(20000);
    const { request, charge } = await newCharge(4500);
    const push = (await app.inject({ method: "POST", url: `/p/${charge.id}/push`, payload: { phone: "5512345678" } })).json();
    expect((await redeem(charge.id, w.pay(verifyIssuerJws(request, jwk).payload))).statusCode).toBe(200);
    await bankApproves(push.sandbox_url);
    const pr = (await paymentRequests("charge"))[0];
    expect(pr!.status).toBe("needs_refund");
  });
});

/**
 * El contador por IP ya no vive en memoria: en Lambda cada intento puede caer en otro proceso,
 * así que dos limitadores distintos tienen que sumar sobre el mismo item.
 */
describe("límites compartidos en DynamoDB", () => {
  it("cuenta entre procesos y dice cuántos segundos faltan", async () => {
    const a = new DdbLimiter(db);
    const b = new DdbLimiter(db);
    const key = `test-${Date.now()}`;
    expect(await a.take(key, 3, 60_000)).toBe(0);
    expect(await b.take(key, 3, 60_000)).toBe(0);
    expect(await a.take(key, 3, 60_000)).toBe(0);
    expect(await b.take(key, 3, 60_000)).toBeGreaterThan(0);
    expect(await a.take(`${key}-otra`, 3, 60_000)).toBe(0);
  });

  it("bloquea el PIN tras 5 intentos fallidos aunque cambie de proceso", async () => {
    const phone = "5500000002";
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ method: "POST", url: "/v1/merchants/login", payload: { phone, pin: "9999" } });
      expect(res.json().error.code).toBe("errors.login_failed");
    }
    const blocked = await app.inject({ method: "POST", url: "/v1/merchants/login", payload: { phone, pin: DEMO_PIN } });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe("errors.too_many_attempts");
    await db.delete({ PK: `PINFAIL#${phone}`, SK: "COUNT" });
  });
});
