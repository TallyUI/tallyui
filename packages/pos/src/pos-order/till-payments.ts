import { type CommandError, knownWarnings } from '@tallyui/core';
import { adminRejected } from './admin-rejected';
import { discardedWithPayBack } from './pay-back';
import type { PosOrderStoreSettlement } from './types';

/** The payments this till took: a locked store payment (storePaymentId set) is the store's earlier money (ADR-090 gate 11). */
export function tillPayments<P extends { storePaymentId?: string }>(payments: readonly P[]): P[] {
  return payments.filter((payment) => payment.storePaymentId === undefined);
}

export function settledAwayOnStore(order: { storeSettlement?: Pick<PosOrderStoreSettlement, 'kind' | 'state'> }): boolean {
  const settlement = order.storeSettlement;
  return (settlement?.kind === 'cancel' || settlement?.kind === 'reverse') && settlement.state === 'done';
}

/** #1741 ruling 2: the legs an applied store answer says failed or may not have been captured. */
export function captureWarnedPayments(order: { syncStatus?: string; warnings?: unknown }) {
  const warnings = order.syncStatus === 'applied' ? knownWarnings(order.warnings) : [];
  return {
    failed: new Set(warnings.filter((warning) => warning.code === 'payment_capture_failed').map((warning) => warning.clientPaymentId)),
    uncertain: new Set(warnings.filter((warning) => warning.code === 'payment_capture_uncertain').map((warning) => warning.clientPaymentId)),
  };
}

/** This till's captured payments, excluding confirmed voids and sales settled away, admin-rejected or discarded with pay-back. */
export function countedTillPayments<P extends { id?: string; storePaymentId?: string; amountMinor?: number; paidBackMinor?: number }>(order: {
  syncStatus?: string; error?: CommandError; warnings?: unknown;
  payments: readonly P[]; storeSettlement?: Pick<PosOrderStoreSettlement, 'kind' | 'state' | 'legs'>;
}): P[] {
  return countedPayments(order, tillPayments(order.payments));
}

function countedPayments<P extends { id?: string }>(order: Parameters<typeof countedTillPayments>[0], legs: P[]): P[] {
  const settlement = order.storeSettlement;
  // #1895: a fully paid-back discard leaves the drawer and Z; owed refunds still read the original legs.
  if (settledAwayOnStore(order) || adminRejected(order) || discardedWithPayBack(order)) return [];
  const { failed, uncertain } = captureWarnedPayments(order);
  const payments = legs.filter(({ id }) => id === undefined || (!failed.has(id) && !uncertain.has(id)));
  return settlement?.kind === 'reverse' ? payments.filter((payment) => !settlement.legs?.some((leg) => leg.done && leg.paymentId === payment.id)) : payments;
}

type CountedLeg = Parameters<typeof countedTillPayments>[0]['payments'][number] & {
  orderPayAttemptId?: string; method: string;
};

/** Till and page legs for the Z's per-method totals. Page legs carry no session and count in the order's. */
export function zCountedPayments<P extends CountedLeg>(order: Parameters<typeof countedTillPayments<P>>[0]): P[] {
  return countedPayments(order, order.payments.filter((leg) => leg.storePaymentId === undefined || leg.orderPayAttemptId !== undefined));
}

/** The same without the page's card and gateway legs: what expected cash and the ledger rows count. */
export function drawerCountedPayments<P extends CountedLeg>(order: Parameters<typeof countedTillPayments<P>>[0]): P[] {
  return zCountedPayments(order).filter((leg) => leg.orderPayAttemptId === undefined || leg.method === 'cash');
}

/** #1741 ruling 2: this till's legs whose capture still needs checking. */
export function paymentsToCheck<P extends { id?: string; storePaymentId?: string; amountMinor?: number; paidBackMinor?: number }>(order: Parameters<typeof countedTillPayments<P>>[0]): P[] {
  if (settledAwayOnStore(order) || adminRejected(order) || discardedWithPayBack(order)) return [];
  const { uncertain } = captureWarnedPayments(order);
  return tillPayments(order.payments).filter(({ id }) => id !== undefined && uncertain.has(id));
}

/** #1741 ruling 2: a sale counts on the Z (its tax by rate, transaction_count) and in the live salesCount unless it is
 * settled away on the store, an admin rejected it, or one of this till's legs failed or may not have been captured. */
export function countsAsZTransaction(order: Parameters<typeof countedTillPayments>[0]): boolean {
  if (settledAwayOnStore(order) || adminRejected(order) || discardedWithPayBack(order)) return false;
  const { failed, uncertain } = captureWarnedPayments(order);
  return !tillPayments(order.payments).some(({ id }) => id !== undefined && (failed.has(id) || uncertain.has(id)));
}
