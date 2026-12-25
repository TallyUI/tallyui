import type { Order } from '../order/types';
import { payBackOwedMinor } from '../pos-order/pay-back';
import { lockedRefundDueMinor } from '../pos-order/refund-due';
import { countsTowardPaid } from './payment-legs';

type Leg = Order['payments'][number];

// Row 501: a net leg (with `tenderedMinor`) returns its `amountMinor`; a leg without `tenderedMinor` is netted as finalize nets it.
// Known limitation (ADR-072 d3, amended 2026-11-22): a pre-#1214 draft's gross leg, voided later, loses its change record.
// #3215: a reopened coupon_invalid or total_mismatch sale that owes money back can't finish with such a leg (`overpaidNewPayment`), so no
// change is netted off it: what the sale owes back is not change, and the new cash goes back in full.
export function cashToReturnMinor(order: Parameters<typeof payBackOwedMinor>[0] & Pick<Order, 'changeDueMinor'>, leg: Leg): number {
  if (leg.tenderedMinor !== undefined || (order.reopenedFor !== 'unknown_variant' && payBackOwedMinor(order) > 0)) return leg.amountMinor;
  let change = order.changeDueMinor - Math.min(order.changeDueMinor, lockedRefundDueMinor(order));
  for (const gross of order.payments.filter(countsTowardPaid).reverse()) {
    if (gross.method !== 'cash' || gross.tenderedMinor !== undefined) continue;
    const share = Math.min(change, gross.amountMinor);
    if (gross.id === leg.id) return leg.amountMinor - share;
    change -= share;
  }
  return leg.amountMinor;
}
