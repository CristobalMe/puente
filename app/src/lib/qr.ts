/**
 * What can a Puente QR contain?
 *   merchant charge  https://<api>/p/<chargeId>#<puente.req JWS>   (one QR, both paths)
 *   client payment   <puente.pay JWS>                                (merchant scans it)
 *   receipt          <puente.rcpt JWS>                               (client scans it)
 */
import { decodeJws } from "./jws.ts";

export type ChargeRequest = { cid: string; mid: string; mname: string; amt: number; non: string; exp: number; iat: number };
export type Receipt = { cid: string; wid: string; mid: string; amt: number; bal: number; ctr: number; iat: number };

export type ScannedQr =
  | { kind: "charge"; url: string; chargeId: string; request: string }
  | { kind: "jws"; typ: string; token: string }
  | { kind: "unknown"; raw: string };

export function parseQr(raw: string): ScannedQr {
  const text = raw.trim();
  const m = text.match(/^(https?:\/\/[^#\s]+\/p\/([0-9a-f-]{36}))#([\w-]+\.[\w-]+\.[\w-]+)$/i);
  if (m) return { kind: "charge", url: m[1]!, chargeId: m[2]!, request: m[3]! };
  if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(text)) {
    try {
      return { kind: "jws", typ: decodeJws(text).header.typ, token: text };
    } catch {
      /* fall through */
    }
  }
  return { kind: "unknown", raw: text };
}

export const mxn = (cents: number) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(cents / 100);
