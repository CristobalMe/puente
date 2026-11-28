/**
 * Compact JWS ES256, the same wire format the backend uses (backend/src/crypto/jws.ts).
 * Pure TypeScript + @noble: no React Native imports, so it runs under `node --test` too.
 */
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";

const enc = new TextEncoder();
const dec = new TextDecoder();

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function b64urlEncode(bytes: Uint8Array | string): string {
  const b = typeof bytes === "string" ? enc.encode(bytes) : bytes;
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
    if (i + 1 < b.length) out += B64[(n >> 6) & 63]!;
    if (i + 2 < b.length) out += B64[n & 63]!;
  }
  return out;
}

export function b64urlDecode(s: string): Uint8Array {
  const clean = s.replace(/=+$/, "");
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error("jws.malformed");
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

export type Jwk = { kty: "EC"; crv: "P-256"; x: string; y: string; kid?: string };

export function decodeJws<T = Record<string, unknown>>(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("jws.malformed");
  return {
    header: JSON.parse(dec.decode(b64urlDecode(parts[0]!))) as { alg: string; typ: string; kid: string },
    payload: JSON.parse(dec.decode(b64urlDecode(parts[1]!))) as T,
  };
}

export function signJws(secretKey: Uint8Array, kid: string, typ: string, payload: object): string {
  const input = `${b64urlEncode(JSON.stringify({ alg: "ES256", typ, kid }))}.${b64urlEncode(JSON.stringify(payload))}`;
  const sig = p256.sign(sha256(enc.encode(input)), secretKey, { prehash: false });
  return `${input}.${b64urlEncode(sig)}`;
}

/**
 * Verifies an issuer-signed token with the pinned JWK. Works with no network.
 * `lowS: false` because Node (the issuer) does not normalize S.
 */
export function verifyIssuerJws<T = Record<string, unknown>>(token: string, jwk: Jwk, typ: string): T {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("jws.malformed");
  const { header, payload } = decodeJws<T>(token);
  if (header.alg !== "ES256" || header.typ !== typ) throw new Error("jws.bad_typ");
  if (jwk.kid && header.kid !== jwk.kid) throw new Error("jws.unknown_key");
  const pub = new Uint8Array([4, ...b64urlDecode(jwk.x), ...b64urlDecode(jwk.y)]);
  const ok = p256.verify(b64urlDecode(parts[2]!), sha256(enc.encode(`${parts[0]}.${parts[1]}`)), pub, { prehash: false, lowS: false });
  if (!ok) throw new Error("jws.bad_signature");
  return payload;
}

/** New P-256 key pair. `seed` = 48 random bytes from the platform CSPRNG. */
export function newKeyPair(seed: Uint8Array) {
  const secretKey = p256.utils.randomSecretKey(seed);
  return { secretKey, publicKeyB64: b64urlEncode(p256.getPublicKey(secretKey, false)) };
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));
