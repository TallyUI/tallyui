import type { PosOrder, PosOrderPayment } from '../pos-order/types';
import type { PosRefund } from '../refund/pos-refund';
import { pageTenderName, refundAmounts, refundCountingSession, takingsKey } from './expected';
import { refundOwnPaymentMinor } from './refund-till-share';

export type PageRefundRow = {
  refund_id: string; session_id: string; late: boolean; method_id: string; name: string; amountMinor: number;
};

export function refundedOrderSelector(refunds: readonly PosRefund[]) {
  const ids = refunds.flatMap((refund) => [refund.orderId, refund.envelope?.payload?.clientOrderId])
    .filter((id): id is string => typeof id === 'string');
  return { $or: [{ id: { $in: ids } }, { 'serverRefs.orderId': { $in: ids } }, { storeOrderId: { $in: ids } }] };
}

/** Match the original legs even when the sale no longer counts. Only page cash belongs in the drawer. */
export function splitPageRefunds(refunds: readonly PosRefund[], orders: readonly PosOrder[]) {
  const pageRefundRows: PageRefundRow[] = [];
  const remaining = refunds.map((refund) => {
    if (refund.status !== 'applied' || !refund.result) return refund;
    const ids = [refund.orderId, refund.envelope?.payload?.clientOrderId];
    const payments = orders.filter((order) => [order.id, order.serverRefs?.orderId, order.storeOrderId]
      .some((id) => typeof id === 'string' && ids.includes(id))).flatMap((order) => order.payments);
    const page = payments.filter((leg) => leg.orderPayAttemptId !== undefined);
    const methods = refund.result.pageMethods;
    const hasMethods = typeof methods === 'object' && methods !== null &&
      (Object.getPrototypeOf(methods) === Object.prototype || Object.getPrototypeOf(methods) === null);
    if (!page.length && !hasMethods) return refund;
    // A reopened order carries the same page payment as earlier store money.
    const otherCard = payments.some((leg) => leg.method !== 'cash' && leg.orderPayAttemptId === undefined
      && (leg.storePaymentId === undefined || !page.some((p) => p.storePaymentId === leg.storePaymentId)));
    const card = otherCard ? undefined : page.find((leg) => leg.method !== 'cash');
    const amounts = new Map<PosOrderPayment, number>();
    const kept = new Map<string, number>();
    const own = card ? refundOwnPaymentMinor(refund) : 0;
    if (card && own) amounts.set(card, own);
    let movedCash = false;
    for (const [key, amount] of refundAmounts(refund)) {
      let leg = key === 'cash' || (key === 'external' && otherCard) ? undefined
        : page.find((p) => key === p.methodId || key === `${p.method}:${p.methodId}`
          || (p.method === 'cash' && key === `external:${p.methodId}`));
      if (!leg && key !== 'cash' && hasMethods && Object.hasOwn(methods, key)) {
        const entry = methods[key];
        if (typeof entry === 'object' && entry !== null &&
          (Object.getPrototypeOf(entry) === Object.prototype || Object.getPrototypeOf(entry) === null) &&
          typeof entry.methodId === 'string' && entry.methodId.length && typeof entry.name === 'string' &&
          typeof entry.cash === 'boolean') {
          const methodId = entry.methodId.slice(0, 64);
          leg = (!entry.cash ? [...page, ...amounts.keys()].find((p) => p.method !== 'cash' && p.methodId === methodId) : undefined) ?? {
            id: key, orderPayAttemptId: refund.id, method: entry.cash ? 'cash' : 'external',
            methodId, reference: entry.name || methodId, amountMinor: amount,
          };
        }
      }
      if (key !== 'cash') leg ??= card;
      if (leg && leg.method !== 'cash') {
        amounts.set(leg, (amounts.get(leg) ?? 0) + amount);
      } else {
        if (leg) movedCash = true;
        if (leg && amount === 0) continue;
        const method = leg ? 'cash' : key;
        kept.set(method, (kept.get(method) ?? 0) + amount);
      }
    }
    if (!movedCash && !amounts.size) return refund;
    const session_id = refundCountingSession(refund);
    for (const [leg, amountMinor] of amounts) {
      if (amountMinor === 0) continue;
      pageRefundRows.push({ refund_id: refund.id, session_id, late: session_id !== refund.sessionId,
        method_id: takingsKey(leg), name: pageTenderName(leg), amountMinor });
    }
    const result = { ...refund.result, byMethod: Object.fromEntries(kept) };
    if (own) delete result.ownPaymentMinor;
    return { ...refund, result };
  });
  return { refunds: remaining, pageRefundRows };
}
