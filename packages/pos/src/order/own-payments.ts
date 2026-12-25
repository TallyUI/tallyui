import type { PosOrderPayment } from '../pos-order/types';
import { legStatus } from '../tender/payment-legs';
import { isLiveLeg } from './order-builder';
import type { Payment } from './types';

type StoredPayment = Pick<PosOrderPayment, 'id' | 'method' | 'takenAt'>;

/**
 * True when a stored order of the same sale holds this payment. Match a till payment by method and `takenAt` because
 * `finalizeOrder` keeps the payment's `takenAt` and its id if the id is a UUID. A payment from an older draft gets a
 * new id and keeps its `takenAt`. Amounts are not compared: finalize nets change off a cash payment.
 */
export function heldByStoredOrder(leg: Payment, stored: readonly StoredPayment[]): boolean {
  return stored.some((payment) => leg.captureMode === 'server' ? payment.id === leg.id
    : leg.takenAt !== undefined && payment.method === leg.method && payment.takenAt === leg.takenAt);
}

/**
 * The live payments of a sale that the stored orders with its `saleId` do not hold: taken, or in motion, on this copy only.
 * A captured payment without `takenAt` that is no server payment is not one (a pre-filled tender, or one from before `takenAt` was kept).
 */
export function ownPayments(payments: readonly Payment[], stored: readonly StoredPayment[]): Payment[] {
  return payments.filter((leg) => isLiveLeg(leg) && leg.reopened !== true && !heldByStoredOrder(leg, stored)
    && (leg.captureMode === 'server' || leg.takenAt !== undefined || legStatus(leg) !== 'captured'));
}

/**
 * The live payments of a copy that the orders which finished its sale do not hold: the cashier has to give these back.
 * Each stored payment answers for one payment of the copy at most, given out in this order:
 * 1. to the live or reopened payment `heldByStoredOrder` matches. One that was given back claims none: the drawer no longer has its money;
 * 2. to a reopened payment without a time, by method and amount, less what finalize paid back on it;
 * 3. to a pre-filled payment: `complete()` stamps its time on the order only, and finalize nets change off cash. A stored payment that
 *    `madeFrom` (stored id -> id on the cart) knows answers for that id only. Others match by method and amount only for a leg outside `enteredThisRun`.
 * A stored card reader payment answers in step 1 only: a payment without a time is never stored as one.
 */
export function paymentsToGiveBack(payments: readonly Payment[], stored: readonly (StoredPayment & Pick<PosOrderPayment, 'amountMinor' | 'tenderedMinor' | 'paidBackMinor' | 'captureMode'>)[],
  madeFrom?: ReadonlyMap<string, string>, enteredThisRun?: ReadonlySet<string>): Payment[] {
  const free = stored.filter((payment) => !payments.some((leg) => (leg.reopened === true || isLiveLeg(leg)) && heldByStoredOrder(leg, [payment])));
  const untimed = (leg: Payment) => leg.takenAt === undefined && (leg.captureMode ?? 'manual') === 'manual';
  /** Takes the first free payment that fits this one, if there is any. */
  const claim = (leg: Payment, fits: (payment: typeof free[number]) => boolean) => {
    const match = free.findIndex((payment) => payment.captureMode !== 'server' && payment.method === leg.method && fits(payment));
    if (match !== -1) free.splice(match, 1);
    return match !== -1;
  };
  const sameAmount = (leg: Payment, payment: typeof free[number]) => payment.amountMinor === leg.amountMinor
    || (payment.method === 'cash' && payment.tenderedMinor === leg.amountMinor);
  for (const leg of payments) if (leg.reopened === true && untimed(leg)) claim(leg, (payment) => payment.takenAt === undefined
    && (sameAmount(leg, payment) || payment.amountMinor + (payment.paidBackMinor ?? 0) === leg.amountMinor));
  return payments.filter((leg) => isLiveLeg(leg) && leg.reopened !== true && !heldByStoredOrder(leg, stored)
    && !(untimed(leg) && legStatus(leg) === 'captured' && (claim(leg, (payment) => madeFrom?.get(payment.id) === leg.id)
      || (!enteredThisRun?.has(leg.id) && claim(leg, (payment) => !madeFrom?.has(payment.id) && sameAmount(leg, payment))))));
}

/** The payments that no stored order of the sale holds. Reopened ones stay: a copy never counts them. */
export function withoutStoredPayments(payments: readonly Payment[], stored: readonly StoredPayment[]): Payment[] {
  return payments.filter((leg) => leg.reopened === true || !heldByStoredOrder(leg, stored));
}

/** A draft document whose `data` keeps only `withoutStoredPayments`: a new object, or the same one when nothing is left out. Its `data` must be readable. */
export function draftWithoutStoredPayments<D extends { data?: unknown }>(draft: D, stored: readonly StoredPayment[]): D {
  const saved = JSON.parse(draft.data as string) as { payments: Payment[] };
  const payments = withoutStoredPayments(saved.payments, stored);
  return payments.length === saved.payments.length ? draft : { ...draft, data: JSON.stringify({ ...saved, payments }) };
}

/** `ownPayments` of a draft document's `data`. Unreadable data has none. */
export function ownDraftPayments(data: unknown, stored: readonly StoredPayment[]): Payment[] {
  try {
    const { payments } = JSON.parse(data as string) as { payments?: unknown };
    return Array.isArray(payments) ? ownPayments(payments, stored) : [];
  } catch { return []; }
}
