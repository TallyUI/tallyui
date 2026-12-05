import { wireMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import type { Payment } from '../order/types';
import { countsTowardPaid } from '../tender/payment-legs';

export type PayBackKind = 'cash_returned' | 'terminal_refund_owed';
export type PayBackRefusal = 'server_leg' | 'leg_not_refundable';
export interface PayBackCut { paymentId: string; minor: number; kind: PayBackKind }
export type PayBackPlan = { cuts: PayBackCut[] } | { refusal: PayBackRefusal };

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
