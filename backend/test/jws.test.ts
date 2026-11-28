import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { p256RawToKey, signJws, verifyJws } from "../src/crypto/jws.js";
import { verifyIssuerJws, WalletSim } from "./wallet-sim.js";

describe("JWS ES256 interop (Node crypto <-> @noble/curves)", () => {
  it("backend verifies a payment signed like the app signs it", () => {
    const w = new WalletSim();
    w.id = "00000000-0000-4000-8000-000000000001";
    const token = w.pay({ cid: "c1", amt: 4500, non: "n1" });
    const { payload } = verifyJws<{ amt: number; ctr: number }>(token, p256RawToKey(w.publicKeyB64), "puente.pay");
    expect(payload.amt).toBe(4500);
    expect(payload.ctr).toBe(1);
  });

  it("app verifies an issuer-signed request with the pinned JWK", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const token = signJws({ alg: "ES256", typ: "puente.req", kid: "k1" }, { cid: "c1", amt: 100 }, privateKey);
    const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
    const out = verifyIssuerJws(token, jwk);
    expect(out.ok).toBe(true);
    expect(out.payload.amt).toBe(100);
  });

  it("rejects tampered payloads, wrong typ and foreign keys", () => {
    const w = new WalletSim();
    w.id = "w";
    const token = w.pay({ cid: "c1", amt: 4500, non: "n1" });
    const [h, , s] = token.split(".");
    const forged = `${h}.${Buffer.from(JSON.stringify({ amt: 1 })).toString("base64url")}.${s}`;
    const key = p256RawToKey(w.publicKeyB64);
    expect(() => verifyJws(forged, key, "puente.pay")).toThrow("jws.bad_signature");
    expect(() => verifyJws(token, key, "puente.rcpt")).toThrow("jws.bad_typ");
    expect(() => verifyJws(token, p256RawToKey(new WalletSim().publicKeyB64), "puente.pay")).toThrow("jws.bad_signature");
  });
});
