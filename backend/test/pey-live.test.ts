/**
 * LivePey against a fake fetch: request shapes match docs.pey.mx (pesos, bankAccountId, metadata),
 * and Standard Webhooks verification behaves like the reference implementation.
 */
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { LivePey, signStandardWebhook, verifyStandardWebhook } from "../src/pey/client.js";

const cfg = loadConfig({ ENVIRONMENT: "test", PEY_MODE: "live", PEY_API_KEY: "sk_test_x", PEY_API_URL: "https://api.pey.mx" });

function fakeFetch(responses: Record<string, { status?: number; body: unknown }>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const key = `${init.method} ${new URL(url).pathname}`;
    const r = responses[key] ?? { status: 404, body: { error: { type: "NOT_FOUND", message: key } } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("LivePey", () => {
  it("creates a CoDi QR in pesos, routed to the merchant's bank account", async () => {
    const { f, calls } = fakeFetch({ "POST /codi/qr": { status: 201, body: { id: "IDC123", qrString: "{\"TYP\":19}" } } });
    const pey = new LivePey(cfg, f);
    const out = await pey.createQr({ amountCents: 4550, concept: "Agua Pura · 20 L", expirationS: 600, bankAccountId: "01BANK", reference: "pr-1" });
    expect(out).toEqual({ providerRef: "IDC123", qrString: "{\"TYP\":19}" });
    expect(calls[0]!.url).toBe("https://api.pey.mx/codi/qr");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer sk_test_x");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      amount: 45.5,
      concept: "Agua Pura  20 L",
      expiration: 600,
      bankAccountId: "01BANK",
      metadata: { pr: "pr-1" },
    });
  });

  it("sends a push to a 10-digit phone and enforces pey's 360 s minimum", async () => {
    const { f, calls } = fakeFetch({ "POST /codi/pn": { body: { transactionId: "01TX", codiId: "12345678901234567890" } } });
    const out = await new LivePey(cfg, f).createPush({ amountCents: 100, concept: "x", expirationS: 60, reference: "pr-2", phone: "+52 55 1234 5678" });
    expect(out.providerRef).toBe("01TX");
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({ amount: 1, phoneNumber: "5512345678", expiration: 360 });
  });

  it("registers a CLABE and reads its CoDi status; looks up payments", async () => {
    const { f } = fakeFetch({
      "POST /bank-account": { body: { id: "01BANK", codiStatus: "PENDING" } },
      "GET /bank-account/01BANK": { body: { id: "01BANK", codiStatus: "ACTIVE" } },
      "GET /transaction/codi/qr/IDC1": { body: { items: [{ id: "01TX", status: "PAID" }], nextToken: null } },
      "GET /transaction/01PN": { body: { id: "01PN", status: "PENDING" } },
    });
    const pey = new LivePey(cfg, f);
    expect(await pey.registerBankAccount({ alias: "a", name: "b", clabe: "002010077777777771", entity: "PERSON" })).toEqual({ id: "01BANK", status: "PENDING" });
    expect((await pey.getBankAccount("01BANK")).status).toBe("ACTIVE");
    expect(await pey.lookupPayment("qr", "IDC1")).toEqual({ paid: true, transactionId: "01TX" });
    expect(await pey.lookupPayment("push", "01PN")).toEqual({ paid: false });
  });

  it("maps pey errors and auth failures", async () => {
    const { f } = fakeFetch({ "GET /transaction/api-key": { status: 401, body: { error: { type: "UNAUTHORIZED", message: "bad key" } } } });
    expect(await new LivePey(cfg, f).checkAuth()).toBe("unauthorized");
  });
});

describe("Standard Webhooks", () => {
  const secret = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
  it("accepts a valid signature (also among several) and rejects tampering or stale timestamps", () => {
    const ts = Math.floor(Date.now() / 1000);
    const body = '{"type":"codi.pn.payment_received"}';
    const sig = signStandardWebhook(secret, "msg_1", ts, body);
    const h = { "webhook-id": "msg_1", "webhook-timestamp": String(ts) };
    expect(verifyStandardWebhook(secret, body, { ...h, "webhook-signature": sig })).toBe(true);
    expect(verifyStandardWebhook(secret, body, { ...h, "webhook-signature": `v1,AAAA ${sig}` })).toBe(true);
    expect(verifyStandardWebhook(secret, body + " ", { ...h, "webhook-signature": sig })).toBe(false);
    const old = ts - 3600;
    expect(verifyStandardWebhook(secret, body, { "webhook-id": "msg_1", "webhook-timestamp": String(old), "webhook-signature": signStandardWebhook(secret, "msg_1", old, body) })).toBe(false);
  });
});
