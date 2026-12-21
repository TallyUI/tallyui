import type { PosOrder, PosOrderPayment } from '../pos-order/types';
import type { OrderPayLink, OrderPayRecord } from './types';

export type ApplyOrderPayOutcome =
  | { kind: 'applied'; order: PosOrder }
  | { kind: 'already' }
  | { kind: 'store_total_differs'; storeTotalMinor: number }
  | { kind: 'refused'; reason: 'mismatch' | 'has_payments' | 'unreadable' | 'unclear' };

/** Lands what the store's page took on its sale, once per attempt: one leg per store payment, held as store money.
 * Every leg books to the session open now, not the one open when the page opened (ruling C); with none open the legs carry
 * no session and wait for `bookHeldOrderPayCash`. Writes nothing itself: the caller stores the returned order. */
export function applyOrderPayRecord(
  order: PosOrder, record: OrderPayRecord, ctx: { openSessionId?: string; link?: Pick<OrderPayLink, 'recordId' | 'storeOrderId'> },
): ApplyOrderPayOutcome {
  if (order.saleId !== record.saleId) return { kind: 'refused', reason: 'mismatch' };
  const storeOrderId = order.serverRefs?.orderId ?? (ctx.link?.recordId === order.id ? ctx.link.storeOrderId : undefined);
  if (storeOrderId === undefined || storeOrderId !== record.storeOrderId) return { kind: 'refused', reason: 'mismatch' };
  if (order.payments.some((leg) => leg.orderPayAttemptId === record.attemptId)) return { kind: 'already' };
  if (order.payments.length > 0) return { kind: 'refused', reason: 'has_payments' };
  if (order.currency !== record.currency) return { kind: 'refused', reason: 'unreadable' };
  if (record.paidMinor !== record.storeTotalMinor || record.payments.some((payment) => !payment.id)) return { kind: 'refused', reason: 'unclear' };
  if (record.storeTotalMinor !== order.totalMinor) return { kind: 'store_total_differs', storeTotalMinor: record.storeTotalMinor };

  const payments = record.payments.map((payment, index): PosOrderPayment => ({
    // Ends in the index and fits the schema's 36 characters: a cut uuid alone would give every leg the same id.
    id: `${record.attemptId.replaceAll('-', '').slice(0, 32)}-${index}`, storePaymentId: payment.id,
    method: payment.drawer ? 'cash' : 'external', methodId: payment.method.slice(0, 64),
    amountMinor: payment.amountMinor, takenAt: record.paidAt, orderPayAttemptId: record.attemptId,
    ...(ctx.openSessionId !== undefined && { sessionId: ctx.openSessionId }),
    ...(payment.title !== undefined && { reference: payment.title }),
  }));
  return { kind: 'applied', order: { ...order, payments } };
}

/** Page cash no session has counted yet. */
export function heldOrderPayCash(order: PosOrder): PosOrderPayment[] {
  return order.payments.filter((leg) => leg.orderPayAttemptId !== undefined && leg.method === 'cash' && leg.sessionId === undefined);
}

/** The amount to show as held: cash the page took that is in no session's count. */
export function heldOrderPayCashMinor(orders: readonly PosOrder[]): number {
  return orders.flatMap(heldOrderPayCash).reduce((sum, leg) => sum + leg.amountMinor, 0);
}

/** Books every held page leg to the session that opened; the same order when none is held. */
export function bookHeldOrderPayCash(order: PosOrder, openSessionId: string): PosOrder {
  const held = order.payments.filter((leg) => leg.orderPayAttemptId !== undefined && leg.sessionId === undefined);
  if (!held.length) return order;
  return { ...order, payments: order.payments.map((leg) => held.includes(leg) ? { ...leg, sessionId: openSessionId } : leg) };
}
