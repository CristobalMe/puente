import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { K, type Ddb } from "../ddb.js";
import { sha256hex, signJws } from "./jws.js";

/**
 * The issuer key signs charge requests and receipts. The app pins its public key,
 * so it can tell a real Puente QR from a fake one with no connection.
 *
 * Se genera en el primer arranque y se guarda en DynamoDB (cifrado en reposo).
 * Producción seria: reemplazar `loadIssuer` por un firmante de KMS/HSM; la llave privada
 * no debería salir nunca del HSM. Mientras tanto, rotarla invalida los QR viejos.
 */
export type Issuer = {
  kid: string;
  publicJwk: Record<string, unknown>;
  sign: (typ: string, payload: object) => string;
  publicKey: KeyObject;
};

type IssuerItem = { kid: string; private_pem: string };

export async function loadIssuer(ddb: Ddb): Promise<Issuer> {
  let row = await ddb.get<IssuerItem>(K.issuer());

  if (!row) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const kid = sha256hex(`${jwk.x}.${jwk.y}`).slice(0, 16);
    const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    try {
      // Dos Lambdas frías a la vez: solo la primera escribe, la otra relee la que ganó.
      await ddb.put(
        { ...K.issuer(), kid, private_pem: pem, public_jwk: { ...jwk, kid, alg: "ES256", use: "sig" }, created_at: new Date().toISOString() },
        "attribute_not_exists(PK)",
      );
    } catch (err) {
      if ((err as { name?: string }).name !== "ConditionalCheckFailedException") throw err;
    }
    row = (await ddb.get<IssuerItem>(K.issuer()))!;
  }

  const privateKey = createPrivateKey(row.private_pem);
  const publicKey = createPublicKey(privateKey);
  const kid = row.kid;
  return {
    kid,
    publicKey,
    publicJwk: { ...publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" },
    sign: (typ, payload) => signJws({ alg: "ES256", typ, kid }, payload, privateKey),
  };
}
