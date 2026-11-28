import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

/**
 * Compact JWS with ES256 (ECDSA P-256 + SHA-256), raw r||s signatures (64 bytes).
 * Same format the app produces with @noble/curves, so both sides verify each other offline.
 *
 * Message types (header `typ`):
 *   puente.req   charge request, signed by the issuer (backend), read by the client app
 *   puente.pay   payment, signed by the client wallet, read by the backend
 *   puente.rcpt  receipt, signed by the issuer, read by the client app
 *   puente.auth  wallet session proof, signed by the client wallet
 */
export type JwsHeader = { alg: "ES256"; typ: string; kid: string };

export const b64url = {
  encode: (buf: Buffer | Uint8Array | string) => Buffer.from(buf).toString("base64url"),
  decode: (s: string) => Buffer.from(s, "base64url"),
};

export function signJws(header: JwsHeader, payload: object, privateKey: KeyObject): string {
  const input = `${b64url.encode(JSON.stringify(header))}.${b64url.encode(JSON.stringify(payload))}`;
  const sig = sign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${input}.${b64url.encode(sig)}`;
}

export function decodeJws<T = Record<string, unknown>>(token: string): { header: JwsHeader; payload: T } {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("jws.malformed");
  return {
    header: JSON.parse(b64url.decode(parts[0]!).toString("utf8")) as JwsHeader,
    payload: JSON.parse(b64url.decode(parts[1]!).toString("utf8")) as T,
  };
}

/** Verifies signature + `alg` + `typ`. Returns the decoded payload or throws. */
export function verifyJws<T = Record<string, unknown>>(token: string, publicKey: KeyObject, typ: string) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("jws.malformed");
  const { header, payload } = decodeJws<T>(token);
  if (header.alg !== "ES256") throw new Error("jws.bad_alg");
  if (header.typ !== typ) throw new Error("jws.bad_typ");
  const sig = b64url.decode(parts[2]!);
  if (sig.length !== 64) throw new Error("jws.bad_signature");
  const ok = verify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, sig);
  if (!ok) throw new Error("jws.bad_signature");
  return { header, payload };
}

/** Uncompressed P-256 point (0x04 || x || y, 65 bytes) in base64url -> Node public key. */
export function p256RawToKey(rawB64: string): KeyObject {
  const raw = b64url.decode(rawB64);
  if (raw.length !== 65 || raw[0] !== 0x04) throw new Error("key.bad_format");
  return createPublicKey({
    key: { kty: "EC", crv: "P-256", x: b64url.encode(raw.subarray(1, 33)), y: b64url.encode(raw.subarray(33)) },
    format: "jwk",
  });
}

export const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");
