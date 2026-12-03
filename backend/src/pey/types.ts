/**
 * Boundary with pey (https://docs.pey.mx). Everything pey-specific lives behind this interface,
 * so the rest of the backend never knows whether it runs against the sandbox or the real API.
 *
 * Amounts cross this boundary in centavos; the live client converts to pesos for pey.
 */
export type BankEntity = "PERSON" | "BUSINESS";
export type BankStatus = "PENDING" | "PROCESSING" | "ACTIVE" | "ERROR";

export type CodiRequest = {
  amountCents: number;
  concept: string;            // lo que ve el cliente en su app bancaria (pey: máx. 40)
  expirationS: number;        // pey: mínimo 360 s
  bankAccountId?: string;     // cuenta (CLABE) del comercio que recibe el dinero
  reference: string;          // nuestro payment_requests.id, viaja en metadata y regresa en el webhook
  origin?: string;            // origen público, solo para los enlaces del sandbox
};

export type PaymentLookup = { paid: boolean; transactionId?: string };

export interface PeyClient {
  readonly mode: "sandbox" | "live";

  /** CoDi QR (Mensaje de Cobro) that any bank app scans. */
  createQr(input: CodiRequest): Promise<{ providerRef: string; qrString: string }>;
  /** CoDi push notification to the payer's 10-digit phone. `sandboxUrl` only in sandbox. */
  createPush(input: CodiRequest & { phone: string }): Promise<{ providerRef: string; sandboxUrl?: string }>;

  registerBankAccount(input: { alias: string; name: string; clabe: string; entity: BankEntity; taxId?: string }): Promise<{
    id: string;
    status: BankStatus;
  }>;
  getBankAccount(id: string): Promise<{ status: BankStatus; errorMessage?: string }>;

  /** Pull-based confirmation, for when a webhook is late or not configured. */
  lookupPayment(kind: "qr" | "push", providerRef: string): Promise<PaymentLookup>;

  /** Cheap authenticated call, used by /health. */
  checkAuth(): Promise<"ok" | "unauthorized" | "error">;

  /** Standard Webhooks signature check over the exact raw body. */
  verifyWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): boolean;
  parseWebhook(body: unknown): PeyWebhook;
}

export type PeyWebhook = {
  type: string;                 // codi.qr.payment_received | codi.pn.payment_received | ...
  transactionId: string;
  reference?: string;           // metadata.externalMetadata.pr (nuestro id)
  codiQrId?: string;            // IDC, solo en pagos de QR
  amountCents: number;
};

export class PeyError extends Error {
  constructor(
    public status: number,
    public type: string,
    message: string,
  ) {
    super(message);
  }
}
