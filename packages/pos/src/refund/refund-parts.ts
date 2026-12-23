import type { PosRefund } from './pos-refund';

export type RefundParts = {
  owed: Array<{ methodId: string; amountMinor: number }>;
  unconfirmedMinor: number;
};

/** ADR-105: owed parts sit outside the refund total. Pending legs already count as returned. */
export function refundPartsOf(refunds: readonly PosRefund[], orderId: string): RefundParts {
  const owed = new Map<string, number>();
  let unconfirmedMinor = 0;
  for (const refund of refunds) {
    if (refund?.orderId !== orderId || refund.status !== 'applied' || !refund.result) continue;
    const result = refund.result;
    if (Array.isArray(result.owed)) {
      for (const part of result.owed) {
        if (typeof part?.methodId !== 'string' || !Number.isSafeInteger(part.totalMinor) || part.totalMinor <= 0) continue;
        owed.set(part.methodId, (owed.get(part.methodId) ?? 0) + part.totalMinor);
      }
    }
    if (!Array.isArray(result.refunds) || !Number.isSafeInteger(result.totalMinor) || result.totalMinor <= 0) continue;
    let pending = 0;
    for (const leg of result.refunds) {
      if (typeof leg?.state !== 'string' || leg.state.toLowerCase() !== 'pending') continue;
      if (Number.isSafeInteger(leg.totalMinor) && leg.totalMinor > 0) pending += leg.totalMinor;
    }
    let cash = 0;
    for (const [method, amount] of Object.entries(result.byMethod ?? {})) {
      if (method !== 'cash' && result.pageMethods?.[method]?.cash !== true) continue;
      if (Number.isSafeInteger(amount) && amount > 0) cash += amount;
    }
    unconfirmedMinor += Math.min(pending, Math.max(0, result.totalMinor - cash));
  }
  return { owed: Array.from(owed, ([methodId, amountMinor]) => ({ methodId, amountMinor })), unconfirmedMinor };
}
