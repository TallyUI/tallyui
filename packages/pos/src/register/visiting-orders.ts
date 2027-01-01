import { replacedOrderIds } from '../pos-order/reopened';
import { countedSessionOf, tillPayments } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';

/**
 * The orders sold elsewhere (in another session, or in none) that hold a till payment counted in this session. `marked` is any
 * orders, in practice those with `otherSessionTakenAt`. Each order is given whole and once: what reads it picks the payments.
 */
export function visitingOrders(sessionId: string, marked: readonly PosOrder[]): PosOrder[] {
  return [...new Map(marked.map((order) => [order.id, order])).values()].filter((order) => order.sessionId !== sessionId
    && tillPayments(order.payments).some((payment) => countedSessionOf(order, payment) === sessionId));
}

/**
 * The orders a session's money is read from: its own (`own`) and the visiting ones, without those another of them replaced. A
 * refused order of this session completed again elsewhere is replaced here, while its number of sales and tax stay with `own`.
 */
export function sessionMoney(sessionId: string, own: readonly PosOrder[], marked: readonly PosOrder[], refused?: readonly PosOrder[]) {
  const ownIds = new Set(own.map((order) => order.id));
  const visiting = visitingOrders(sessionId, marked).filter((order) => !ownIds.has(order.id));
  const all = [...own, ...visiting];
  const replaced = replacedOrderIds(all, refused);
  return { visiting, replaced, money: all.filter((order) => !replaced.has(order.id)) };
}
