import type { PaymentMethodDescriptor } from '@tallyui/core';
import { countsTowardPaid, lockedRefundDueMinor, newPaymentFirst, overpaidCaptured, overpaidNewPayment, overpaidNotRefundable, overpaidOnReader, payBackDescriptor, payBackCuts, payBackPlan, type Order, type PayBackCut } from '@tallyui/pos';
import type { useT } from '../i18n';
import { saleErrorText } from './sale-error-text';

/** ADR-090 gate 36 (desk Q4): changeDueMinor counts locked legs; what they hold beyond the total is the store's refund due, never till change. */
export function refundDueMinor(order: Order): number {
  return Math.min(order.changeDueMinor, lockedRefundDueMinor(order));
}

export { payBackCuts };

/** The cashier's line for one cut: "Return {amount} in cash" or "Refund {amount} to {method}", the method's title falling back to the generic phrase. */
export function payBackLine(t: ReturnType<typeof useT>, money: (minor: number) => string, cut: PayBackCut, order: Order, methods: readonly PaymentMethodDescriptor[]): string {
  return cut.kind === 'cash_returned'
    ? t('pos_checkout.pay_back_cash', { amount: money(cut.minor) }) : t('pos_checkout.pay_back_terminal', { amount: money(cut.minor),
      method: payBackDescriptor(methods, order.payments.find((leg) => leg.id === cut.paymentId)!)?.title?.trim() || t('pos_checkout.pay_back_method_fallback') });
}

/** Why a coupon_invalid or total_mismatch sale can't finish with what it owes back, in complete()'s own words; null when it can. An unknown_variant sale says it when an item is removed. `readerTaken` is the sale's readerPaymentTaken, asked only when it owes something back. */
export function payBackRefused(t: ReturnType<typeof useT>, money: (minor: number) => string, order: Order, methods: readonly PaymentMethodDescriptor[], readerTaken: () => boolean = () => false): string | null {
  const plan = order.reopenedFor === 'unknown_variant' ? null : payBackPlan(order, methods);
  if (plan && newPaymentFirst(order, plan, readerTaken())) return saleErrorText(t, overpaidNewPayment(money(plan.owedMinor)));
  if (!plan || !('refusal' in plan)) return null;
  const blocked = order.payments.find((leg) => leg.id === plan.paymentId), amount = money(plan.owedMinor);
  return saleErrorText(t, plan.refusal === 'server_leg' ? (readerTaken() ? overpaidCaptured : overpaidOnReader)(amount) : overpaidNotRefundable(amount, blocked && payBackDescriptor(methods, blocked)?.title));
}

/** The change the till hands over: the tendered change, and what the sale holds beyond its total less what finalizeOrder pays back. */
export function tillChangeMinor(order: Order, methods: readonly PaymentMethodDescriptor[]): number {
  const plan = payBackPlan(order, methods);
  // A sale that can't finish before its new payment, or its reader payment, comes off has no change to hand over.
  if (newPaymentFirst(order, plan, true)) return 0;
  // An unknown_variant sale whose pay-back is refused keeps its existing figure.
  const owedMinor = plan && ('cuts' in plan || order.reopenedFor !== 'unknown_variant') ? plan.owedMinor : 0;
  const tenderedChange = order.payments.reduce((sum, leg) => sum + (!leg.locked && countsTowardPaid(leg) ? leg.changeMinor ?? 0 : 0), 0);
  return order.changeDueMinor - refundDueMinor(order) - owedMinor + tenderedChange;
}

/** The change still to hand over on a sale that another order finished: of the payments taken on this copy that the order does not hold. `heldElsewhere` never names a reopened payment. */
export function copyChangeMinor(order: Order, heldElsewhere: readonly string[] = []): number {
  return order.payments.reduce((sum, leg) => sum + (!leg.locked && !leg.reopened && countsTowardPaid(leg) && !heldElsewhere.includes(leg.id) ? leg.changeMinor ?? 0 : 0), 0);
}
