/**
 * Boundary with pey (CoDi provider). Everything CoDi-specific lives behind this interface,
 * so the rest of the backend never knows whether it runs against the sandbox or the real API.
 */
export type CreatePaymentRequest = {
  amountCents: number;
  concept: string;        // texto que el cliente ve en la app de su banco
  reference: string;      // nuestro id (payment_requests.id) para conciliar
  phone?: string;         // si viene, CoDi push al celular; si no, enlace/QR
  origin?: string;        // origen público para enlaces propios (sandbox)
};

export type CreatedPaymentRequest = {
  providerRef: string;    // id del Mensaje de Cobro en pey
  payUrl: string;         // enlace de pago CoDi (abre la app del banco)
};

export type PeyEvent = {
  eventId: string;
  providerRef: string;
  status: "paid" | "rejected" | "expired";
};

export interface PeyClient {
  readonly mode: "sandbox" | "live";
  createPaymentRequest(input: CreatePaymentRequest): Promise<CreatedPaymentRequest>;
  /** `rawBody` is the exact bytes received; never re-serialize before checking the signature. */
  verifyWebhook(rawBody: string, signature: string | undefined): boolean;
  parseWebhook(body: unknown): PeyEvent;
}
