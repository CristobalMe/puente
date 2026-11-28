// @noble/curves blinds scalar multiplication with crypto.getRandomValues. Hermes may not expose Web Crypto,
// so back it with the platform CSPRNG from expo-crypto. Import this file once, before any signing.
import * as ExpoCrypto from "expo-crypto";

const g = globalThis as { crypto?: { getRandomValues?: <T extends ArrayBufferView>(a: T) => T } };
if (!g.crypto?.getRandomValues) {
  g.crypto = { ...(g.crypto ?? {}), getRandomValues: <T extends ArrayBufferView>(a: T) => ExpoCrypto.getRandomValues(a as never) as T };
}

export const randomBytes = (n: number) => ExpoCrypto.getRandomBytes(n);
