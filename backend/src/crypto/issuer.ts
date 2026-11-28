import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import type { Db } from "../db.js";
import { sha256hex, signJws } from "./jws.js";

/**
 * The issuer key signs charge requests and receipts. The app pins its public key,
 * so it can tell a real Puente QR from a fake one with no connection.
 *
 * Dev: generated on first boot and stored in Postgres.
 * Production: replace `loadIssuer` with a KMS/HSM signer; the private key must never touch the DB.
 */
export type Issuer = {
  kid: string;
  publicJwk: Record<string, unknown>;
  sign: (typ: string, payload: object) => string;
  publicKey: KeyObject;
};

export async function loadIssuer(db: Db): Promise<Issuer> {
  let row = (await db.query("SELECT kid, private_pem FROM issuer_keys WHERE active ORDER BY created_at DESC LIMIT 1")).rows[0] as
    | { kid: string; private_pem: string }
    | undefined;

  if (!row) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const kid = sha256hex(`${jwk.x}.${jwk.y}`).slice(0, 16);
    const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    await db.query(
      "INSERT INTO issuer_keys (kid, private_pem, public_jwk) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [kid, pem, { ...jwk, kid, alg: "ES256", use: "sig" }],
    );
    row = (await db.query("SELECT kid, private_pem FROM issuer_keys WHERE active ORDER BY created_at DESC LIMIT 1")).rows[0];
  }

  const privateKey = createPrivateKey(row!.private_pem);
  const publicKey = createPublicKey(privateKey);
  const kid = row!.kid;
  return {
    kid,
    publicKey,
    publicJwk: { ...publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" },
    sign: (typ, payload) => signJws({ alg: "ES256", typ, kid }, payload, privateKey),
  };
}
