import { drawerCountedPayments, zCountedPayments } from '../pos-order/till-payments';
import type { PosOrder, PosOrderPayment } from '../pos-order/types';
import { stampSession, type RegisterSessionCollection } from '../register/session-store';
import type { OrderPayLink, OrderPayRecord } from './types';

export type ApplyOrderPayOutcome =
  | { kind: 'applied'; order: PosOrder }
  | { kind: 'already' }
  | { kind: 'store_total_differs'; storeTotalMinor: number }
  | { kind: 'refused'; reason: 'mismatch' | 'session' | 'has_payments' | 'unreadable' | 'unclear' };

/** Applies the page's payments once per attempt when the sale's session matches the open one.
 * Page legs carry no session and count in the order's. Page cash waits for a session only on a register using sessions. */
export function applyOrderPayRecord(
  order: PosOrder, record: OrderPayRecord, ctx: { registerId?: string; openSessionId?: string; link?: Pick<OrderPayLink, 'recordId' | 'storeOrderId'> },
): ApplyOrderPayOutcome {
  if (order.saleId !== record.saleId) return { kind: 'refused', reason: 'mismatch' };
  const storeOrderId = order.serverRefs?.orderId ?? (ctx.link?.recordId === order.id ? ctx.link.storeOrderId : undefined);
  if (storeOrderId === undefined || storeOrderId !== record.storeOrderId) return { kind: 'refused', reason: 'mismatch' };
  if (order.payments.some((leg) => leg.orderPayAttemptId === record.attemptId)) return { kind: 'already' };
  if (order.sessionId !== ctx.openSessionId) return { kind: 'refused', reason: 'session' };
  if (order.payments.length > 0) return { kind: 'refused', reason: 'has_payments' };
  if (order.currency !== record.currency) return { kind: 'refused', reason: 'unreadable' };
  if (record.paidMinor !== record.storeTotalMinor || record.payments.some((payment) => !payment.id)) return { kind: 'refused', reason: 'unclear' };
  if (record.storeTotalMinor !== order.totalMinor) return { kind: 'store_total_differs', storeTotalMinor: record.storeTotalMinor };

  const payments = record.payments.map((payment, index): PosOrderPayment => ({
    // Ends in the index and fits the schema's 36 characters: a cut uuid alone would give every leg the same id.
    id: `${record.attemptId.replaceAll('-', '').slice(0, 32)}-${index}`, storePaymentId: payment.id,
    method: payment.drawer ? 'cash' : 'external', methodId: payment.method.slice(0, 64),
    amountMinor: payment.amountMinor, takenAt: record.paidAt, orderPayAttemptId: record.attemptId,
    ...(ctx.registerId !== undefined && { orderPayRegisterId: ctx.registerId }),
    ...(payment.title !== undefined && { reference: payment.title }),
  }));
  return { kind: 'applied', order: { ...order, payments } };
}

export function isHeldOrderPay(order: PosOrder, registerId: string): boolean {
  return order.sessionId === undefined && order.countedInClosureOf === undefined && order.payments.length > 0
    && order.payments.every((leg) => leg.orderPayAttemptId !== undefined && leg.orderPayRegisterId === registerId)
    && zCountedPayments(order).length > 0;
}

export function heldOrderPayCash(order: PosOrder, registerId: string): PosOrderPayment[] {
  return isHeldOrderPay(order, registerId) ? drawerCountedPayments(order) : [];
}

/** The amount to show as held: cash the page took that is in no session's count. */
export function heldOrderPayCashMinor(orders: readonly PosOrder[], registerId: string, currency?: string): number {
  return orders.filter((order) => currency === undefined || order.currency.toUpperCase() === currency.toUpperCase())
    .flatMap((order) => heldOrderPayCash(order, registerId)).reduce((sum, leg) => sum + leg.amountMinor, 0);
}

/** Books the whole page sale, including a card-only sale. The caller stores the stamped order. */
export async function bookHeldOrderPay(order: PosOrder, sessionId: string, sessions: RegisterSessionCollection, registerId: string): Promise<PosOrder> {
  if (!isHeldOrderPay(order, registerId)) return order;
  const { lateSessionId: _late, ...sale } = order;
  return stampSession(sale, sessionId, sessions);
}
