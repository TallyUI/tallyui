import { countsTowardPaid, lockedRefundDueMinor, type Order } from '@tallyui/pos';

/** ADR-090 gate 36 (desk Q4): changeDueMinor counts locked legs; what they hold beyond the total is the store's refund due, never till change. */
export function refundDueMinor(order: Order): number {
  return Math.min(order.changeDueMinor, lockedRefundDueMinor(order));
}

/** The cash the till hands back: change due less the store's refund due, plus each live unlocked cash leg's own recorded change. */
export function tillChangeMinor(order: Order): number {
  return order.changeDueMinor - refundDueMinor(order) + order.payments.reduce((sum, leg) => sum + (!leg.locked && countsTowardPaid(leg) ? leg.changeMinor ?? 0 : 0), 0);
}
