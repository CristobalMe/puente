import { EventEmitter } from "node:events";

/**
 * Charge status fan-out for the merchant screen (SSE).
 * In-process only: with several API replicas, swap for Postgres LISTEN/NOTIFY.
 */
export type ChargeEvent = { chargeId: string; status: string; paidVia?: string | null };

export class ChargeEvents {
  private bus = new EventEmitter().setMaxListeners(0);
  publish(e: ChargeEvent) {
    this.bus.emit(e.chargeId, e);
  }
  subscribe(chargeId: string, fn: (e: ChargeEvent) => void) {
    this.bus.on(chargeId, fn);
    return () => this.bus.off(chargeId, fn);
  }
}
