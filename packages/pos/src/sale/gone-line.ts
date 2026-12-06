import { isLiveLeg } from '../order/order-builder';
import type { Order } from '../order/types';

export type GoneLineWayOut = 'remove' | 'discard' | 'cancel_payment';
/** #1843 (desk, 5 Dec 2026): what the cashier can do about a gone line on a reopened unknown_variant sale; null when there is none. 'cancel_payment' while a new live leg turns off pay-back removal (payBackDraft). */
export function goneLineWayOut(order: Order): GoneLineWayOut | null {
  if (order.reopenedFor !== 'unknown_variant' || !order.lineItems.some((line) => line.unavailable === true)) return null;
  if (order.coupons?.length || order.discounts.some((discount) => discount.couponCode !== undefined)
    || order.lineItems.every((line) => line.unavailable === true)) return 'discard';
  if (order.payments.some((payment) => isLiveLeg(payment) && payment.reopened !== true)) return 'cancel_payment';
  return 'remove';
}
