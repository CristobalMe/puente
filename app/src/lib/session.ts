/** In-memory hand-off between screens (avoids pushing signed tokens through route params). */
import type { ChargeRequest } from "./qr.ts";

export const session: {
  scanned?: { url: string; request: string; claims: ChargeRequest };
  receipt?: { amt: number; bal: number; mname?: string };
} = {};
