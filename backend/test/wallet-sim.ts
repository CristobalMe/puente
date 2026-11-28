/**
 * Simulates the phone wallet with the same library and byte format the Expo app uses
 * (app/src/lib/jws.ts). If this test passes, an app-signed payment verifies on the backend.
 */
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";

const enc = new TextEncoder();
const b64u = (b: Uint8Array | string) => Buffer.from(typeof b === "string" ? enc.encode(b) : b).toString("base64url");

export class WalletSim {
  readonly secretKey = p256.utils.randomSecretKey();
  readonly publicKeyB64 = b64u(p256.getPublicKey(this.secretKey, false));
  id = "";
  counter = 0;

  sign(typ: string, payload: object) {
    const input = `${b64u(JSON.stringify({ alg: "ES256", typ, kid: this.id }))}.${b64u(JSON.stringify(payload))}`;
    // prehash:false + explicit sha256 keeps the exact bytes obvious and identical to the app.
    const sig = p256.sign(sha256(enc.encode(input)), this.secretKey, { prehash: false });
    return `${input}.${b64u(sig)}`;
  }

  auth() {
    return this.sign("puente.auth", { wid: this.id, iat: Math.floor(Date.now() / 1000) });
  }

  pay(req: { cid: string; amt: number; non: string }) {
    this.counter += 1;
    return this.sign("puente.pay", { wid: this.id, cid: req.cid, amt: req.amt, non: req.non, ctr: this.counter, iat: Math.floor(Date.now() / 1000) });
  }
}

/**
 * Verifies an issuer-signed JWS the way the app does: with the pinned JWK and noble.
 * `lowS: false` matters: Node's ECDSA does not normalize S, so about half of its signatures are "high-S".
 */
export function verifyIssuerJws(token: string, jwk: { x: string; y: string }) {
  const [h, p, s] = token.split(".");
  const pub = new Uint8Array([4, ...Buffer.from(jwk.x, "base64url"), ...Buffer.from(jwk.y, "base64url")]);
  const ok = p256.verify(Buffer.from(s!, "base64url"), sha256(enc.encode(`${h}.${p}`)), pub, { prehash: false, lowS: false });
  return { ok, payload: JSON.parse(Buffer.from(p!, "base64url").toString("utf8")) };
}
