import { countedSessionOf } from '../pos-order/till-payments';
import type { PosOrder, PosOrderCorrectedTender } from '../pos-order/types';

type Tender = Pick<PosOrderCorrectedTender, 'method' | 'methodId'>;
type Asked = Pick<PosOrderCorrectedTender, 'by' | 'byName' | 'approvedBy' | 'approvedByName' | 'at'>;

/** One change of a payment's method, as `writeClosure` freezes it in the closure's breakdowns. */
type TenderChangeRow = {
  order_id: string; sale: string; payment_id: string; amount_minor: number; currency?: string;
  from_method: string; from_method_id?: string; to_method: string; to_method_id?: string;
  by: string; by_name?: string; approved_by?: string; approved_by_name?: string; at: string;
};

/**
 * The changes of payment method on the payments a session counts, for its closing report to name: those the store confirmed, and
 * those it has not answered. Information only: a payment counts under its own `method`, so an unconfirmed one counts under the old.
 */
export function closureTenderChanges(orders: readonly PosOrder[], sessionId: string, currency: string | undefined, replaced: ReadonlySet<string>) {
  const confirmed: TenderChangeRow[] = [], unconfirmed: TenderChangeRow[] = [];
  for (const order of orders) {
    if (replaced.has(order.id)) continue;
    const orderCurrency = order.currency.toUpperCase();
    for (const payment of order.payments) {
      if (countedSessionOf(order, payment) !== sessionId) continue;
      const row = (from: Tender, to: Tender, asked: Asked): TenderChangeRow => ({
        order_id: order.id, sale: order.serverRefs?.displayId || order.id, payment_id: payment.id, amount_minor: payment.amountMinor,
        ...(currency && orderCurrency !== currency.toUpperCase() ? { currency: orderCurrency } : {}),
        from_method: from.method, ...(from.methodId ? { from_method_id: from.methodId } : {}),
        to_method: to.method, ...(to.methodId ? { to_method_id: to.methodId } : {}),
        by: asked.by, ...(asked.byName ? { by_name: asked.byName } : {}),
        ...(asked.approvedBy ? { approved_by: asked.approvedBy } : {}),
        ...(asked.approvedByName ? { approved_by_name: asked.approvedByName } : {}), at: asked.at,
      });
      const { correctedFrom = [], correction } = payment;
      // Each entry is what the payment was before its change, so the next entry (or the payment itself) is what it became.
      confirmed.push(...correctedFrom.map((entry, index) => row(entry, correctedFrom[index + 1] ?? payment, entry)));
      if (correction) unconfirmed.push(row(payment, correction, correction));
    }
  }
  return { confirmed, unconfirmed };
}
