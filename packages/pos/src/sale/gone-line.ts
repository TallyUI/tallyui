import { isLiveLeg } from '../order/order-builder';
import type { Order } from '../order/types';

/** #1899: the marked lines the catalogue sells again. Clear-only: never returns an unmarked line. */
export function goneMarksToClear(order: Order, variantGone: (productId: string, variantId?: string) => boolean): string[] {
  if (order.reopenedFor !== 'unknown_variant') return [];
  return order.lineItems.filter((line) => line.unavailable === true && !line.custom && variantGone(line.productId, line.variantId) === false).map((line) => line.id);
}

/** #1899 review (desk ruling 2): true when a clear of `ids` on a reopened sale must wait, as it would leave no working exit. */
export function goneClearHeld(order: Order, ids: string[], cashRounding: boolean): boolean {
  const after = { ...order, lineItems: order.lineItems.map((line) => {
    if (!ids.includes(line.id)) return line;
    const { unavailable: _unavailable, ...sold } = line;
    return sold;
  }) };
  const wayOut = goneLineWayOut(after);
  if (wayOut === null) return order.lineItems.some((line) => line.unavailable === true) && (order.cashRoundings?.length ?? 0) > 0 && !cashRounding;
  return wayOut !== 'discard' && goneLineWayOut(order) === 'discard';
}

export type GoneLineWayOut = 'remove' | 'discard' | 'cancel_payment';
/** #1843 (desk, 5 Dec 2026): what the cashier can do about a gone line on a reopened unknown_variant sale; null when there is none. 'cancel_payment' while a new live leg turns off pay-back removal (payBackDraft). */
export function goneLineWayOut(order: Order): GoneLineWayOut | null {
  if (order.reopenedFor !== 'unknown_variant' || !order.lineItems.some((line) => line.unavailable === true)) return null;
  if (order.coupons?.length || order.discounts.some((discount) => discount.couponCode !== undefined)
    || order.lineItems.every((line) => line.unavailable === true)) return 'discard';
  if (order.payments.some((payment) => isLiveLeg(payment) && payment.reopened !== true)) return 'cancel_payment';
  return 'remove';
}
