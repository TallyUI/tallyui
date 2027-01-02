import { isTakenAt } from '../order/taken-at';
import { tillPayments } from './till-payments';
import type { PosOrder } from './types';

/** For an order with no readable time: any value puts it on the index, and nothing reads the time itself. */
const UNKNOWN_TIME = new Date(0).toISOString();

function createdAtTime(createdAt: string): string {
  const time = new Date(createdAt);
  const iso = Number.isFinite(time.getTime()) ? time.toISOString() : undefined;
  return isTakenAt(iso) ? iso : UNKNOWN_TIME;
}

/** The latest time of this till's payments that count in a session other than the order's; an order with no session is other than all of them. */
export function otherSessionTakenAt(order: Pick<PosOrder, 'createdAt' | 'sessionId' | 'payments'>): string | undefined {
  // A migration reads what an older build wrote: it must not throw.
  const payments = Array.isArray(order.payments) ? order.payments.filter((payment) => payment != null) : [];
  return tillPayments(payments)
    .filter((payment) => payment.sessionId !== undefined && payment.sessionId !== order.sessionId && !payment.sentWithoutSession)
    .map(({ takenAt }) => isTakenAt(takenAt) ? takenAt : createdAtTime(order.createdAt)).sort().at(-1);
}

/** The order with its `otherSessionTakenAt` mark set, or removed when it holds no such payment. Call it on every change of an order's `sessionId`. */
export function markOtherSession(order: PosOrder): PosOrder {
  const at = otherSessionTakenAt(order);
  if (at === order.otherSessionTakenAt) return order;
  const { otherSessionTakenAt: _stale, ...rest } = order;
  return at === undefined ? rest : { ...rest, otherSessionTakenAt: at };
}
