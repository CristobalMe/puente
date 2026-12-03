import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Config } from "../config.js";
import type { CreatePaymentRequest, CreatedPaymentRequest, PeyClient, PeyEvent } from "./types.js";

export function hmacHex(secret: string, body: string) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

function safeEqualHex(a: string, b: string) {
  const ab = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ab.length === bb.length && ab.length > 0 && timingSafeEqual(ab, bb);
}

// Webhook body shape. ⚠️ Adjust to pey's real payload once you have their docs.
const webhookSchema = z.object({
  id: z.string(),
  data: z.object({
    id: z.string(),
    status: z.enum(["paid", "rejected", "expired"]),
  }),
});

abstract class BasePey implements PeyClient {
  abstract readonly mode: "sandbox" | "live";
  constructor(protected cfg: Config) {}
  abstract createPaymentRequest(input: CreatePaymentRequest): Promise<CreatedPaymentRequest>;

  verifyWebhook(rawBody: string, signature: string | undefined) {
    if (!signature) return false;
    return safeEqualHex(hmacHex(this.cfg.PEY_WEBHOOK_SECRET, rawBody), signature.replace(/^sha256=/, ""));
  }

  parseWebhook(body: unknown): PeyEvent {
    const b = webhookSchema.parse(body);
    return { eventId: b.id, providerRef: b.data.id, status: b.data.status };
  }
}

/**
 * Sandbox: no network. The pay URL opens a local "bank app" page (/sandbox/codi/:ref)
 * with Approve / Reject buttons that emit a signed webhook, exactly like pey would.
 */
export class SandboxPey extends BasePey {
  readonly mode = "sandbox" as const;
  async createPaymentRequest(input: CreatePaymentRequest): Promise<CreatedPaymentRequest> {
    const ref = `sbx_${randomBytes(9).toString("base64url")}`;
    return { providerRef: ref, payUrl: `${input.origin ?? this.cfg.PUBLIC_API_URL}/sandbox/codi/${ref}` };
  }
}

/**
 * Live: real pey API. ⚠️ Endpoint path and field names below are placeholders:
 * replace them with the ones in pey's docs. The hackathon only scores integrations
 * running in pey's production environment.
 */
export class LivePey extends BasePey {
  readonly mode = "live" as const;
  async createPaymentRequest(input: CreatePaymentRequest): Promise<CreatedPaymentRequest> {
    const res = await fetch(`${this.cfg.PEY_API_URL}/codi/payment-requests`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.cfg.PEY_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        amount: input.amountCents / 100,
        concept: input.concept.slice(0, 40),
        reference: input.reference,
        ...(input.phone ? { phone: input.phone } : {}),
      }),
    });
    if (!res.ok) throw new Error(`pey ${res.status}: ${await res.text()}`);
    const body = (await res.json()) as { id: string; payment_url: string };
    return { providerRef: body.id, payUrl: body.payment_url };
  }
}

export function createPey(cfg: Config): PeyClient {
  return cfg.PEY_MODE === "live" ? new LivePey(cfg) : new SandboxPey(cfg);
}
