// Run: npm test  (node --test with type stripping; no React Native needed)
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { test } from "node:test";
import { b64urlDecode, b64urlEncode, decodeJws, newKeyPair, signJws, verifyIssuerJws, type Jwk } from "./jws.ts";
import { parseQr } from "./qr.ts";

test("base64url round-trips and matches Node", () => {
  for (let n = 0; n < 40; n++) {
    const b = new Uint8Array(randomBytes(n));
    assert.equal(b64urlEncode(b), Buffer.from(b).toString("base64url"));
    assert.deepEqual(b64urlDecode(b64urlEncode(b)), b);
  }
});

test("verifies issuer tokens signed by Node, including high-S signatures", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = { ...(publicKey.export({ format: "jwk" }) as Jwk), kid: "k1" };
  for (let i = 0; i < 20; i++) {
    const input = `${b64urlEncode(JSON.stringify({ alg: "ES256", typ: "puente.req", kid: "k1" }))}.${b64urlEncode(JSON.stringify({ i }))}`;
    const sig = sign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" });
    const token = `${input}.${Buffer.from(sig).toString("base64url")}`;
    assert.equal(verifyIssuerJws<{ i: number }>(token, jwk, "puente.req").i, i);
  }
});

test("signs payments with the expected header", () => {
  const { secretKey } = newKeyPair(new Uint8Array(randomBytes(48)));
  const token = signJws(secretKey, "wallet-1", "puente.pay", { amt: 4500 });
  const { header, payload } = decodeJws<{ amt: number }>(token);
  assert.deepEqual(header, { alg: "ES256", typ: "puente.pay", kid: "wallet-1" });
  assert.equal(payload.amt, 4500);
});

test("parses the merchant QR into url + charge id + signed request", () => {
  const id = "3f8b6a52-1f0e-4c4a-9a31-2c1b1f6c9d10";
  const q = parseQr(`http://192.168.1.20:8000/p/${id}#aaa.bbb.ccc`);
  assert.deepEqual(q, { kind: "charge", url: `http://192.168.1.20:8000/p/${id}`, chargeId: id, request: "aaa.bbb.ccc" });
  assert.equal(parseQr("hola").kind, "unknown");
});
