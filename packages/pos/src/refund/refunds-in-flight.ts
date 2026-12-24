import type { PosRefundCollection } from './pos-refund';

// Sends, reads and releases of one order's refunds run one at a time in this single-instance till (#1290, #3250).
const inFlight = new WeakMap<PosRefundCollection, Map<string, Promise<unknown>>>();

/** The running call per order, by refundOrderKey. A caller deletes only its own entry. */
export function refundsInFlight(refunds: PosRefundCollection): Map<string, Promise<unknown>> {
  let calls = inFlight.get(refunds);
  if (!calls) { calls = new Map(); inFlight.set(refunds, calls); }
  return calls;
}

export const refundOrderKey = (orderId: string): string => `order:${encodeURIComponent(orderId)}`;
