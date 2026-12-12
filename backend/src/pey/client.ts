import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Config } from "../config.js";
import { PeyError, type BankStatus, type CodiRequest, type PaymentLookup, type PeyClient, type PeyWebhook } from "./types.js";

// ---------------------------------------------------------------------------------------------
// Standard Webhooks (https://www.standardwebhooks.com), the scheme pey signs with.
//   signed content = `${webhook-id}.${webhook-timestamp}.${raw body}`
//   key            = base64-decoded secret after the "whsec_" prefix
//   header         = "v1,<base64 HMAC-SHA256>" (several, space-separated, during rotation)
// ---------------------------------------------------------------------------------------------
const TOLERANCE_S = 5 * 60;

function webhookKey(secret: string) {
  return Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
}

export function signStandardWebhook(secret: string, id: string, timestamp: number, body: string) {
  return `v1,${createHmac("sha256", webhookKey(secret)).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

export function verifyStandardWebhook(secret: string, raw: string, headers: Record<string, string | string[] | undefined>) {
  const h = (k: string) => {
    const v = headers[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const id = h("webhook-id");
  const ts = Number(h("webhook-timestamp"));
  const sigs = h("webhook-signature");
  if (!secret || !id || !Number.isFinite(ts) || !sigs) return false;
  if (Math.abs(Date.now() / 1000 - ts) > TOLERANCE_S) return false;
  const expected = Buffer.from(signStandardWebhook(secret, id, ts, raw).slice(3), "base64");
  return sigs.split(" ").some((s) => {
    const [version, value] = s.split(",");
    if (version !== "v1" || !value) return false;
    const got = Buffer.from(value, "base64");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

// pey's payment events are flat objects (docs.pey.mx/docs/webhooks/codi/qr and /pn).
const webhookSchema = z.object({
  type: z.string(),
  transactionId: z.string(),
  amount: z.number(),
  codiQrId: z.string().optional(),
  metadata: z.object({ externalMetadata: z.record(z.string(), z.unknown()).optional() }).partial().optional(),
});

function parsePeyWebhook(body: unknown): PeyWebhook {
  const b = webhookSchema.parse(body);
  const ref = b.metadata?.externalMetadata?.pr;
  return {
    type: b.type,
    transactionId: b.transactionId,
    reference: typeof ref === "string" ? ref : undefined,
    codiQrId: b.codiQrId,
    amountCents: Math.round(b.amount * 100),
  };
}

const pesos = (cents: number) => Math.round(cents) / 100;
const concept40 = (s: string) => s.replace(/[^\p{L}\p{N} .,#\-]/gu, "").slice(0, 40) || "Pago";

// ---------------------------------------------------------------------------------------------
// Sandbox: no network. QR strings and push "notifications" point to a local fake bank page
// (/sandbox/codi/:ref) whose Approve button settles the payment exactly like a pey webhook would.
// ---------------------------------------------------------------------------------------------
export class SandboxPey implements PeyClient {
  readonly mode = "sandbox" as const;
  constructor(private cfg: Config) {}

  private url(ref: string, origin?: string) {
    return `${origin ?? this.cfg.PUBLIC_API_URL}/sandbox/codi/${ref}`;
  }
  async createQr(i: CodiRequest) {
    const ref = `sbx_${randomBytes(9).toString("base64url")}`;
    return { providerRef: ref, qrString: this.url(ref, i.origin) };
  }
  async createPush(i: CodiRequest & { phone: string }) {
    const ref = `sbx_${randomBytes(9).toString("base64url")}`;
    return { providerRef: ref, sandboxUrl: this.url(ref, i.origin) };
  }
  async registerBankAccount() {
    return { id: `sbx_bank_${randomBytes(8).toString("hex")}`, status: "ACTIVE" as BankStatus };
  }
  async getBankAccount() {
    return { status: "ACTIVE" as BankStatus };
  }
  async lookupPayment(): Promise<PaymentLookup> {
    return { paid: false };
  }
  async checkAuth() {
    return "ok" as const;
  }
  verifyWebhook(raw: string, headers: Record<string, string | string[] | undefined>) {
    return verifyStandardWebhook(this.cfg.PEY_WEBHOOK_SECRET, raw, headers);
  }
  parseWebhook(body: unknown) {
    return parsePeyWebhook(body);
  }
}

// ---------------------------------------------------------------------------------------------
// Live: https://api.pey.mx with `Authorization: Bearer <api key>`.
// ---------------------------------------------------------------------------------------------
export class LivePey implements PeyClient {
  readonly mode = "live" as const;
  constructor(
    private cfg: Config,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  private async call<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
    // Puente se despliega antes de que exista la llave (se pone después en SSM). Sin llave no se
    // molesta a pey: se contesta como lo haría pey ante una llave inválida.
    if (!this.cfg.PEY_API_KEY) throw new PeyError(401, "NO_API_KEY", "PEY_API_KEY no está configurada");
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.cfg.PEY_API_URL}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.cfg.PEY_API_KEY}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new PeyError(503, "NETWORK", (err as Error).message);
    }
    const text = await res.text();
    const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      const e = (data.error ?? {}) as { type?: string; message?: string };
      throw new PeyError(res.status, e.type ?? `HTTP_${res.status}`, e.message ?? text.slice(0, 200));
    }
    return data as T;
  }

  private meta(i: CodiRequest) {
    return { pr: i.reference };
  }

  async createQr(i: CodiRequest) {
    const r = await this.call<{ id: string; qrString: string }>("POST", "/codi/qr", {
      amount: pesos(i.amountCents),
      concept: concept40(i.concept),
      expiration: Math.max(360, i.expirationS),
      ...(i.bankAccountId ? { bankAccountId: i.bankAccountId } : {}),
      metadata: this.meta(i),
    });
    return { providerRef: r.id, qrString: r.qrString };
  }

  async createPush(i: CodiRequest & { phone: string }) {
    const r = await this.call<{ transactionId: string; codiId: string }>("POST", "/codi/pn", {
      amount: pesos(i.amountCents),
      phoneNumber: i.phone.replace(/\D/g, "").slice(-10),
      concept: concept40(i.concept),
      expiration: Math.max(360, i.expirationS),
      ...(i.bankAccountId ? { bankAccountId: i.bankAccountId } : {}),
      metadata: this.meta(i),
    });
    return { providerRef: r.transactionId };
  }

  async registerBankAccount(i: { alias: string; name: string; clabe: string; entity: "PERSON" | "BUSINESS"; taxId?: string }) {
    const r = await this.call<{ id: string; codiStatus: BankStatus }>("POST", "/bank-account", {
      alias: i.alias.slice(0, 255),
      name: i.name.slice(0, 255),
      clabe: i.clabe,
      entity: i.entity,
      ...(i.taxId ? { taxId: i.taxId } : {}),
    });
    return { id: r.id, status: r.codiStatus };
  }

  async getBankAccount(id: string) {
    const r = await this.call<{ codiStatus: BankStatus; errorMessage?: string }>("GET", `/bank-account/${encodeURIComponent(id)}`);
    return { status: r.codiStatus, errorMessage: r.errorMessage };
  }

  async lookupPayment(kind: "qr" | "push", providerRef: string): Promise<PaymentLookup> {
    if (kind === "push") {
      const t = await this.call<{ id: string; status: "PENDING" | "PAID" }>("GET", `/transaction/${encodeURIComponent(providerRef)}`);
      return t.status === "PAID" ? { paid: true, transactionId: t.id } : { paid: false };
    }
    const list = await this.call<{ items: { id: string; status: string }[] }>(
      "GET",
      `/transaction/codi/qr/${encodeURIComponent(providerRef)}`,
    );
    const paid = list.items?.find((t) => t.status === "PAID");
    return paid ? { paid: true, transactionId: paid.id } : { paid: false };
  }

  async checkAuth() {
    try {
      await this.call("GET", "/transaction/api-key");
      return "ok" as const;
    } catch (err) {
      return err instanceof PeyError && (err.status === 401 || err.status === 403) ? ("unauthorized" as const) : ("error" as const);
    }
  }

  verifyWebhook(raw: string, headers: Record<string, string | string[] | undefined>) {
    return verifyStandardWebhook(this.cfg.PEY_WEBHOOK_SECRET, raw, headers);
  }
  parseWebhook(body: unknown) {
    return parsePeyWebhook(body);
  }
}

export function createPey(cfg: Config): PeyClient {
  return cfg.PEY_MODE === "live" ? new LivePey(cfg) : new SandboxPey(cfg);
}
