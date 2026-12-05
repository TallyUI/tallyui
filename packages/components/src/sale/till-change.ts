import type { PaymentMethodDescriptor } from '@tallyui/core';
import { countsTowardPaid, lockedRefundDueMinor, planPayBack, type Order } from '@tallyui/pos';

/** ADR-090 gate 36 (desk Q4): changeDueMinor counts locked legs; what they hold beyond the total is the store's refund due, never till change. */
export function refundDueMinor(order: Order): number {
  return Math.min(order.changeDueMinor, lockedRefundDueMinor(order));
}

/** Matches finalizeOrder's pay-back condition: a planned pay-back leaves only the tendered change. */
export function tillChangeMinor(order: Order, methods: PaymentMethodDescriptor[] | undefined): number {
  const payBack = order.reopenedFor === 'unknown_variant' && !order.storeOrder && !order.afterClose && order.paidMinor > order.totalMinor;
  const payBackPlan = payBack && planPayBack(order.payments, order.paidMinor - order.totalMinor, methods);
  const cuts = payBackPlan && 'cuts' in payBackPlan ? payBackPlan.cuts : undefined;
  const tenderedChange = order.payments.reduce((sum, leg) => sum + (!leg.locked && countsTowardPaid(leg) ? leg.changeMinor ?? 0 : 0), 0);
  return cuts ? tenderedChange : order.changeDueMinor - refundDueMinor(order) + tenderedChange;
}
