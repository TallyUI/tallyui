import type { PosOrderPayment } from '../pos-order/types';
import { legStatus } from '../tender/payment-legs';
import { isLiveLeg } from './order-builder';
import type { Payment } from './types';

type StoredPayment = Pick<PosOrderPayment, 'id' | 'method' | 'takenAt'>;

/**
 * True when a stored order of the same sale holds this payment. `finalizeOrder` keeps a server payment's id; any other payment gets a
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

/** `ownPayments` of a draft document's `data`. Unreadable data has none. */
export function ownDraftPayments(data: unknown, stored: readonly StoredPayment[]): Payment[] {
  try {
    const { payments } = JSON.parse(data as string) as { payments?: unknown };
    return Array.isArray(payments) ? ownPayments(payments, stored) : [];
  } catch { return []; }
}
