import { wireMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import type { Order, Payment } from '../order/types';
import type { PosOrderPayment } from './types';
import { countsTowardPaid } from '../tender/payment-legs';

/** How a reopened sale's held card leg ended (vendurepos/app#875). 'cancelled' means the provider confirmed the cancel.
 * 'released' means the till let the hold go after the provider had no record of it (#1980); it may still be held at the provider. */
export type HoldEndReason = 'released' | 'cancelled';

/** An ended hold written before the field existed reads as 'cancelled'. */
export function readHoldEndReason(payment: { holdCancelledMinor?: number; holdEndReason?: HoldEndReason }): HoldEndReason | undefined {
  if ((payment.holdCancelledMinor ?? 0) <= 0) return undefined;
  return payment.holdEndReason === 'released' ? 'released' : 'cancelled';
}

export type PayBackKind = 'cash_returned' | 'terminal_refund_owed';
export type PayBackRefusal = 'server_leg' | 'leg_not_refundable';
export interface PayBackCut { paymentId: string; minor: number; kind: PayBackKind }
export type PayBackPlan = { cuts: PayBackCut[] } | { refusal: PayBackRefusal };
export type DiscardPayBackPlan = { cuts: PayBackCut[] } | { refusal: PayBackRefusal; paymentId: string };

/** #1895 (desk D1/D3, 6 Dec 2026): every counting till leg paid back in full. A full refund is not a partial one, so
 * refunds.partial does not block it; a server leg or a method with refunds.via 'none' (or no descriptor) refuses the whole plan. */
export function planDiscardPayBack(
  payments: readonly { id: string; method: string; methodId?: string; amountMinor: number; captureMode?: string; status?: Payment['status']; locked?: boolean; storePaymentId?: string }[],
  methods: readonly PaymentMethodDescriptor[],
): DiscardPayBackPlan {
  const cuts: PayBackCut[] = [];
  for (const leg of payments) {
    if (!countsTowardPaid(leg) || leg.locked || leg.storePaymentId !== undefined || leg.amountMinor <= 0) continue;
    if (leg.captureMode === 'server') return { refusal: 'server_leg', paymentId: leg.id };
    if (leg.method !== 'cash') {
      const refunds = payBackDescriptor(methods, leg)?.capabilities.refunds;
      if (!refunds || refunds.via === 'none') return { refusal: 'leg_not_refundable', paymentId: leg.id };
    }
    cuts.push({ paymentId: leg.id, minor: leg.amountMinor, kind: leg.method === 'cash' ? 'cash_returned' : 'terminal_refund_owed' });
  }
  return { cuts };
}

/** A rejected original with every leg at zero and at least one paid back or its hold cancelled. */
export function discardedWithPayBack(order: { syncStatus?: string; payments: readonly { amountMinor?: number; paidBackMinor?: number; holdCancelledMinor?: number }[] }): boolean {
  return order.syncStatus === 'rejected' && order.payments.every((leg) => leg.amountMinor === 0)
    && order.payments.some((leg) => (leg.paidBackMinor ?? 0) > 0 || (leg.holdCancelledMinor ?? 0) > 0);
}

/** The planned pay-back cuts (finalizeOrder's condition term for term), or undefined when the sale pays nothing back. Shared by the Tender pane, the closing ledger and tillChangeMinor. */
export function payBackCuts(order: Pick<Order, 'reopenedFor' | 'storeOrder' | 'afterClose' | 'paidMinor' | 'totalMinor' | 'payments'>, methods: readonly PaymentMethodDescriptor[]): PayBackCut[] | undefined {
  const payBack = order.reopenedFor === 'unknown_variant' && !order.storeOrder && !order.afterClose && order.paidMinor > order.totalMinor;
  const payBackPlan = payBack && planPayBack(order.payments, order.paidMinor - order.totalMinor, methods);
  return payBackPlan && 'cuts' in payBackPlan ? payBackPlan.cuts : undefined;
}

/** Mirrors finalize.ts's cut loop so the display can show the cut before the sale completes. */
export function markPayBackCuts(payments: readonly PosOrderPayment[], cuts: readonly PayBackCut[]): PosOrderPayment[] {
  return payments.map((leg) => {
    const payment = { ...leg }, cut = cuts.find((entry) => entry.paymentId === leg.id);
    if (!cut) return payment;
    payment.amountMinor -= cut.minor;
    if (payment.method === 'cash' && payment.tenderedMinor !== undefined) payment.changeMinor = (payment.changeMinor ?? 0) + cut.minor;
    payment.paidBackMinor = cut.minor;
    payment.paidBackKind = cut.kind;
    return payment;
  });
}

export function payBackDescriptor(methods: readonly PaymentMethodDescriptor[], leg: Pick<Payment, 'method' | 'methodId'>) {
  return methods.find((method) => method.id === (leg.methodId ?? leg.method) && wireMethodOf(method) === leg.method);
}

export function planPayBack(
  payments: readonly Pick<Payment, 'id' | 'method' | 'methodId' | 'amountMinor' | 'captureMode' | 'status' | 'locked'>[],
  overpaidMinor: number, methods: readonly PaymentMethodDescriptor[],
): PayBackPlan {
  const cuts: PayBackCut[] = [];
  if (overpaidMinor <= 0) return { cuts };
  const legs = payments.filter((leg) => countsTowardPaid(leg) && !leg.locked).reverse();
  let left = overpaidMinor;
  for (const kind of ['cash_returned', 'terminal_refund_owed'] as const) {
    for (const leg of legs) {
      if (leg.captureMode === 'server' || (leg.method === 'cash') !== (kind === 'cash_returned')) continue;
      if (kind === 'terminal_refund_owed') {
        const refunds = payBackDescriptor(methods, leg)?.capabilities.refunds;
        if (!refunds?.partial || refunds.via === 'none') continue;
      }
      const minor = Math.min(left, leg.amountMinor);
      if (minor > 0) {
        cuts.push({ paymentId: leg.id, minor, kind });
        left -= minor;
        if (left === 0) return { cuts };
      }
    }
  }
  return { refusal: legs.some((leg) => leg.captureMode === 'server') ? 'server_leg' : 'leg_not_refundable' };
}
/** The legs order.create sends (desk ruling Q6, 5 Dec 2026); the store's `recorded` count is over these. */
export function sentPayments<T extends { amountMinor: number; paidBackMinor?: number; holdCancelledMinor?: number }>(payments: readonly T[]): T[] {
  return payments.filter((payment) => !(payment.amountMinor === 0 && ((payment.paidBackMinor ?? 0) > 0 || (payment.holdCancelledMinor ?? 0) > 0)));
}
