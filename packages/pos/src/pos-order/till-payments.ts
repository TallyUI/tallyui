import { type CommandError, knownWarnings } from '@tallyui/core';
import { adminRejected } from './admin-rejected';
import { captureStates } from './capture-state';
import { discardedWithPayBack, sentPayments } from './pay-back';
import type { PosOrderPaymentOutcome, PosOrderStoreSettlement } from './types';

/** The payments this till took directly, excluding both earlier store money and the pay page. */
export function tillPayments<P extends { storePaymentId?: string }>(payments: readonly P[]): P[] {
  return payments.filter((payment) => payment.storePaymentId === undefined);
}

/** Every leg taken for this sale on the till or its pay page, excluding earlier store money. */
export function salePayments<P extends { storePaymentId?: string; orderPayAttemptId?: string }>(payments: readonly P[]): P[] {
  return payments.filter((leg) => leg.storePaymentId === undefined || leg.orderPayAttemptId !== undefined);
}

/**
 * The session a payment counts in for expected cash, takings, held money, cards to check and its cash rounding (the number of sales,
 * tax and discounts follow the sale's session; ADR-107 has the table for the rest): its own, else its order's. An order sold
 * elsewhere that holds a payment of an open session is found by `otherSessionTakenAt` and read for that payment (`visitingOrders`). None when the till told the store that no session holds it
 * (`sentWithoutSession`): the store leaves it out of the order's session, so the till does too.
 * Not for handing money back: that asks which session's drawer must be open (`payBackSessionOf`).
 */
export function countedSessionOf(order: { sessionId?: string }, payment: { sessionId?: string; sentWithoutSession?: true }): string | undefined {
  return payment.sentWithoutSession ? undefined : payment.sessionId ?? order.sessionId;
}

/**
 * The session that must be open to hand a payment's money back: its own, else its order's. One sent without a session may have been
 * sold by any session its sale was completed in (`soldInSessionIds` and the order's), so all of them must be the open one: the answer
 * is the first that is not.
 */
export function payBackSessionOf(payment: { sessionId?: string; soldInSessionIds?: readonly string[] }, order: { sessionId?: string; lateSessionId?: string },
  openSessionId: string | undefined): string | undefined {
  if (payment.sessionId !== undefined || !payment.soldInSessionIds?.length) return payment.sessionId ?? order.sessionId;
  return [...payment.soldInSessionIds, order.sessionId ?? order.lateSessionId].find((id) => id !== undefined && id !== openSessionId) ?? openSessionId;
}

export function settledAwayOnStore(order: { storeSettlement?: Pick<PosOrderStoreSettlement, 'kind' | 'state'> }): boolean {
  const settlement = order.storeSettlement;
  return (settlement?.kind === 'cancel' || settlement?.kind === 'reverse') && settlement.state === 'done';
}

/** #1741 ruling 2: the legs an applied store answer says failed or may not have been captured. */
export function captureWarnedPayments(order: Parameters<typeof captureStates>[0]) {
  const failed = new Set<string>(), uncertain = new Set<string>();
  for (const [id, current] of captureStates(order)) {
    if (current.state === 'failed') failed.add(id);
    if (current.state === 'uncertain') uncertain.add(id);
  }
  // With both original warnings the leg stays in both sets until its first outcome.
  if (failed.size) for (const warning of knownWarnings(order.warnings)) {
    if (warning.code === 'payment_capture_uncertain' && failed.has(warning.clientPaymentId)
      && !order.paymentOutcomes?.some(row => row.paymentId === warning.clientPaymentId)) uncertain.add(warning.clientPaymentId);
  }
  return { failed, uncertain };
}

/** This till's captured payments, excluding confirmed voids and sales settled away, admin-rejected or discarded with pay-back. */
export function countedTillPayments<P extends { id?: string; storePaymentId?: string; amountMinor?: number; paidBackMinor?: number }>(order: {
  syncStatus?: string; error?: CommandError; warnings?: unknown; paymentOutcomes?: readonly PosOrderPaymentOutcome[];
  payments: readonly P[]; storeSettlement?: Pick<PosOrderStoreSettlement, 'kind' | 'state'> & {
    legs?: readonly Readonly<NonNullable<PosOrderStoreSettlement['legs']>[number]>[];
  };
}): P[] {
  return countedPayments(order, tillPayments(order.payments));
}

export function excludedSale(order: Parameters<typeof countedTillPayments>[0]): boolean {
  // #1895: a fully paid-back discard leaves the drawer and Z; owed refunds still read the original legs.
  return settledAwayOnStore(order) || adminRejected(order) || discardedWithPayBack(order);
}

function countedPayments<P extends { id?: string }>(order: Parameters<typeof countedTillPayments>[0], legs: P[]): P[] {
  const settlement = order.storeSettlement;
  if (excludedSale(order)) return [];
  const { failed, uncertain } = captureWarnedPayments(order);
  const payments = legs.filter(({ id }) => id === undefined || (!failed.has(id) && !uncertain.has(id)));
  return settlement?.kind === 'reverse' ? payments.filter((payment) => !settlement.legs?.some((leg) => leg.done && leg.paymentId === payment.id)) : payments;
}

type CountedLeg = Parameters<typeof countedTillPayments>[0]['payments'][number] & {
  orderPayAttemptId?: string; method: string;
};

/** Till and page legs for the Z's per-method totals. Page legs carry no session and count in the order's. */
export function zCountedPayments<P extends CountedLeg>(order: Parameters<typeof countedTillPayments<P>>[0]): P[] {
  return countedPayments(order, salePayments(order.payments));
}

/** Drawer ledger and expected tenders include page cash. Page cards and gateways count separately in sales. */
export function drawerCountedPayments<P extends CountedLeg>(order: Parameters<typeof countedTillPayments<P>>[0]): P[] {
  return zCountedPayments(order).filter((leg) => leg.orderPayAttemptId === undefined || leg.method === 'cash');
}

/** #1741 ruling 2: this till's legs whose capture still needs checking. */
export function paymentsToCheck<P extends { id?: string; storePaymentId?: string; amountMinor?: number; paidBackMinor?: number }>(order: Parameters<typeof countedTillPayments<P>>[0]): P[] {
  if (excludedSale(order)) return [];
  const { uncertain } = captureWarnedPayments(order);
  return tillPayments(order.payments).filter(({ id }) => id !== undefined && uncertain.has(id));
}

/** #1741 ruling 2: a sale counts on the Z (its tax by rate, transaction_count) and in the live salesCount unless it is
 * settled away on the store, an admin rejected it, or one of this till's legs failed or may not have been captured. */
export function countsAsZTransaction(order: Parameters<typeof countedTillPayments>[0]): boolean {
  if (excludedSale(order)) return false;
  const { failed, uncertain } = captureWarnedPayments(order);
  return !tillPayments(order.payments).some(({ id }) => id !== undefined && (failed.has(id) || uncertain.has(id)));
}

/** What one stored sale counts as, by the register's own rule. */
export interface SaleFigures<P> {
  /** The sale counts in the number of sales, items, discounts and tax. */
  counts: boolean;
  /** The payments that count as taken, page payments included; earlier store money is not. */
  taken: P[];
  /** Card money the store has not confirmed. */
  toCheckMinor: number;
  /** Card money the store says was not captured. */
  failedMinor: number;
}

/**
 * Figures for the whole sale, excluding refunds. For one session's takings, use only payments
 * whose `payment.sessionId ?? order.sessionId` matches that session, and none with `sentWithoutSession`. First leave out orders in
 * `replacedOrderIds(orders)` because their successors hold the sales. A pending order counts
 * and its warnings are ignored until the store has applied it.
 */
export function saleFigures<P extends CountedLeg & { id: string; amountMinor: number }>(
  order: Parameters<typeof countedTillPayments<P>>[0],
): SaleFigures<P> {
  const { failed } = captureWarnedPayments(order);
  return {
    counts: countsAsZTransaction(order),
    taken: sentPayments(zCountedPayments(order)),
    toCheckMinor: paymentsToCheck(order).reduce((sum, leg) => failed.has(leg.id) ? sum : sum + leg.amountMinor, 0),
    failedMinor: excludedSale(order) ? 0 : tillPayments(order.payments)
      .reduce((sum, leg) => failed.has(leg.id) ? sum + leg.amountMinor : sum, 0),
  };
}
