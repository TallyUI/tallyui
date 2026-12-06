import type { PaymentMethodDescriptor } from '@tallyui/core';
import { countsTowardPaid, lockedRefundDueMinor, payBackDescriptor, payBackCuts, type Order, type PayBackCut } from '@tallyui/pos';
import type { useT } from '../i18n';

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

/** Matches finalizeOrder's pay-back condition: a planned pay-back leaves only the tendered change. */
export function tillChangeMinor(order: Order, methods: readonly PaymentMethodDescriptor[]): number {
  const cuts = payBackCuts(order, methods);
  const tenderedChange = order.payments.reduce((sum, leg) => sum + (!leg.locked && countsTowardPaid(leg) ? leg.changeMinor ?? 0 : 0), 0);
  return cuts ? tenderedChange : order.changeDueMinor - refundDueMinor(order) + tenderedChange;
}
