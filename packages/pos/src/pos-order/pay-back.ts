import { wireMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import type { Order, Payment } from '../order/types';
import type { PosOrderPayment } from './types';
import { countsTowardPaid } from '../tender/payment-legs';

export type PayBackKind = 'cash_returned' | 'terminal_refund_owed';
export type PayBackRefusal = 'server_leg' | 'leg_not_refundable';
export interface PayBackCut { paymentId: string; minor: number; kind: PayBackKind }
export type PayBackPlan = { cuts: PayBackCut[] } | { refusal: PayBackRefusal };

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
export function sentPayments<T extends { amountMinor: number; paidBackMinor?: number }>(payments: readonly T[]): T[] {
  return payments.filter((payment) => !(payment.amountMinor === 0 && (payment.paidBackMinor ?? 0) > 0));
}
