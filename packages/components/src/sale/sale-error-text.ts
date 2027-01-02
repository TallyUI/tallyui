import {
  ADDRESS_CHANGE_REFUSED, CARD_PAYMENT_ON_READER, CASH_NOT_PAYABLE, CASH_PICK_LIMIT, CASH_SETTLE_LIMIT, CASH_WAITS_FOR_PAYMENT, COUPON_CARRIED, COUPON_CARRY_STALE,
  COUPON_CODE_EMPTY, COUPON_SALE_CHANGED, COUPONS_REPRICING, CUSTOM_FACT_REFUSED, CUSTOMER_RETAX_REFUSED, DISCARD_PAY_BACK_DONE, DISCARD_PAY_BACK_FAILED, DISCARD_SERVER_LEG, DISCOUNTS_UNSUPPORTED,
  SALE_BELOW_ZERO, RETURN_WITH_COUPON, COUPON_WITH_RETURN, RETURN_LINES_UNAVAILABLE,
  HOLD_CANCEL_NOT_SAVED, HOLD_CANCEL_UNFINISHED, HOLD_RELEASE_UNCONFIRMED, HOLD_RELEASE_NOT_SAVED, INVALID_QUANTITY, LINE_EDIT_REFUSED, META_CHANGE_REFUSED, META_INVALID, NOTHING_DUE, NOTHING_TO_ROUND_AGAINST,
  PAYMENT_NOT_RELEASABLE, RELEASE_NEEDS_REASON,
  PARTIAL_UNRESOLVED, PAYMENT_IN_MOTION, PAYMENT_TAKEN, REGISTER_CLOSING, REOPEN_COUPON_LINES, REOPEN_DISCARD_PAY_BACK, REOPEN_DISCARD_PAY_BACK_UNAVAILABLE,
  REOPEN_LAST_LINE, REOPEN_LEG_NOT_REFUNDABLE, REOPEN_LINE_STILL_SOLD, REOPEN_LINE_UNAVAILABLE, REOPEN_LINE_UNAVAILABLE_CANCEL, REOPEN_LINE_UNAVAILABLE_DISCARD,
  REOPEN_ROUNDING_CHANGED, REOPEN_SERVER_LEG, REOPEN_SESSION_CLOSED, REOPEN_PAYMENT_NO_SESSION, RESTORE_STALE, SALE_CARD_IN_PROGRESS, SALE_FINISHED, PARKED_SALE_UNCHECKED, SALE_UNCHECKED, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_PAID, SALE_FINISHED_ELSEWHERE_READER, SALE_FINISHED_ELSEWHERE_IN_MOTION, SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_NOT_TAKEN, SALE_FINISHED_ELSEWHERE_STORE_ORDER, SALE_HAS_PAYMENT, REOPENED_SALE_HAS_PAYMENT, SALE_IN_TENDER,
  SALE_PARTLY_PAID, SALE_SAVING, SERVER_LEG_BEFORE_UPDATE, SERVER_LEG_UNKNOWN, TAX_EXEMPT_CONVERTED_LINE, TAX_EXEMPT_COUPONS, TAX_EXEMPT_LOCKED,
  TAX_EXEMPT_PAYMENT_TAKEN, TAX_EXEMPT_REASON_LOCKED, TAX_EXEMPT_REASON_NEEDS_TEXT, TAX_EXEMPT_REASON_NOT_EXEMPT, TAX_EXEMPT_REASON_NOT_SENDABLE,
  TAX_EXEMPT_REASON_REMOVED, TAX_EXEMPT_REASON_REQUIRED, TAX_EXEMPT_REASON_UNAVAILABLE, TAX_EXEMPT_REMOVED, TAX_EXEMPT_UNAVAILABLE, TAX_IDS_CHANGE_REFUSED,
  PARKED_SALE_GONE, PARKED_CASH_PARTLY, PARKED_CASH_ALREADY_RECORDED,
  PARKED_CASH_ANSWER_NEEDED, PARKED_CASH_CHANGED, PARKED_CASH_UNKNOWN_SESSION, PARKED_CASH_CLOSING, PARKED_CASH_NOT_RECORDED,
  EARLIER_CASH_NEEDS_RECORD, EARLIER_CASH_NOT_SET_UP, EARLIER_CASH_STILL_OPEN, EARLIER_CASH_OTHER_REGISTER, EARLIER_CASH_UNKNOWN_SESSION, EARLIER_CASH_NO_SESSION, EARLIER_CASH_NOT_RECORDED, EARLIER_CASH_ALREADY_RETURNED,
  EARLIER_CASH_CLOSING, EARLIER_CASH_UNPROVEN, EARLIER_CASH_SALE_FINISHED, EARLIER_CASH_SETTLE_ONLY,
  TENDER_GATE_FAILED, TENDER_GATE_NOT_ASKED, TENDER_SALE_CHANGED, VOID_LATER_CASH_FIRST,
  RESTART_PAYMENT_UNCHECKED, RESTART_LEG_UNCHECKED, RESTART_RELEASE_NOT_RECORDED, RESTART_REVERSAL_NOT_RECORDED, RESTART_LOOKUP_FIRST, SERVER_AMOUNT_OVER, RESTART_AMOUNT_NOT_RECORDED, RESTART_CHECK_PAYMENT,
  ACTIVE_SALE_HAS_PAYMENT, ADDRESS_ZONE_UNKNOWN, AFTER_CLOSE_PAYMENTS_CHANGED, COUPONS_NEED_CONNECTION, COUPONS_UNSUPPORTED, PARKED_DISCARD_NEEDS_APPROVAL, PARKED_PAYMENT_IN_MOTION, PARKED_SALE_DISCARDED, PARKED_PENDING_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, SALE_SETTLE_ONLY, SALE_SETTLE_ONLY_PARK, PART_QUANTITY_COUPONS,
  REOPENED_NOT_LOADED, REOPEN_TAX_IDS_DROPPED, SPLIT_FIXED_DISCOUNT, SPLIT_PART_QUANTITY, STORE_ORDER_OPEN_HERE, TAX_EXEMPT_REOPEN_REFUSED, TAX_IDS_INVALID, UPDATE_UNSENDABLE_MESSAGE,
  discardLegNotRefundable, overpaidNotRefundable, overpaidOnReader, overpaidSessionClosed, overpaidLateSale, overpaidCaptured, overpaidNewPayment, parkedTotalChanged,
  PARKED_PAYMENT_ENTERED, PARKED_SALE_SAVING, PARKED_SALE_SAVING_CASH, enteredNotCompleted, enteredMoreThanDue,
} from '@tallyui/pos';
import type { useT } from '../i18n';
import { NUMBER_TOO_LARGE, READ_AS_SCAN, READ_AS_SCAN_CHECK } from './entry-limits';

/** Every refusal `@tallyui/pos` exports (`use-sale.ts` and the other pos files), by its English, → its catalogue key. The catalogue English equals the constant. */
const KEYS = new Map<string, string>([
  [PARKED_SALE_UNCHECKED, 'pos_sale.parked_sale_unchecked'],
  [SALE_UNCHECKED, 'pos_sale.sale_unchecked'],
  [PARKED_SALE_GONE, 'pos_sale.parked_sale_gone'],
  [PARKED_CASH_PARTLY, 'pos_sale.parked_cash_partly'],
  [PARKED_CASH_ALREADY_RECORDED, 'pos_sale.parked_cash_already_recorded'],
  [PARKED_CASH_ANSWER_NEEDED, 'pos_sale.parked_cash_answer_needed'],
  [PARKED_CASH_CHANGED, 'pos_sale.parked_cash_changed'],
  [PARKED_CASH_UNKNOWN_SESSION, 'pos_sale.parked_cash_unknown_session'],
  [PARKED_CASH_CLOSING, 'pos_sale.parked_cash_closing'],
  [PARKED_CASH_NOT_RECORDED, 'pos_sale.parked_cash_not_recorded'],
  [EARLIER_CASH_NEEDS_RECORD, 'pos_sale.earlier_cash_needs_record'],
  [EARLIER_CASH_NOT_SET_UP, 'pos_sale.earlier_cash_not_set_up'],
  [EARLIER_CASH_STILL_OPEN, 'pos_sale.earlier_cash_still_open'],
  [EARLIER_CASH_OTHER_REGISTER, 'pos_sale.earlier_cash_other_register'],
  [EARLIER_CASH_UNKNOWN_SESSION, 'pos_sale.earlier_cash_unknown_session'],
  [EARLIER_CASH_NO_SESSION, 'pos_sale.earlier_cash_no_session'],
  [EARLIER_CASH_CLOSING, 'pos_sale.earlier_cash_closing'],
  [EARLIER_CASH_UNPROVEN, 'pos_sale.earlier_cash_unproven'],
  [EARLIER_CASH_SALE_FINISHED, 'pos_sale.earlier_cash_sale_finished'],
  [EARLIER_CASH_SETTLE_ONLY, 'pos_sale.earlier_cash_settle_only'],
  [EARLIER_CASH_NOT_RECORDED, 'pos_sale.earlier_cash_not_recorded'],
  [EARLIER_CASH_ALREADY_RETURNED, 'pos_sale.earlier_cash_already_returned'],
  [VOID_LATER_CASH_FIRST, 'pos_checkout.void_later_cash_first'],
  [REOPEN_LINE_UNAVAILABLE, 'pos_checkout.line_unavailable'],
  [REOPEN_LINE_UNAVAILABLE_DISCARD, 'pos_checkout.line_unavailable_discard'],
  [REOPEN_LINE_UNAVAILABLE_CANCEL, 'pos_checkout.line_unavailable_cancel'],
  [CASH_NOT_PAYABLE, 'pos_checkout.cash_not_payable_typed'],
  [CASH_WAITS_FOR_PAYMENT, 'pos_checkout.cash_waits_for_payment'],
  [CASH_PICK_LIMIT, 'pos_checkout.cash_pick_limit'],
  [CASH_SETTLE_LIMIT, 'pos_checkout.cash_settle_limit'],
  [SERVER_LEG_UNKNOWN, 'pos_checkout.server_leg_unknown'],
  [DISCOUNTS_UNSUPPORTED, 'pos_sale.discounts_unsupported'],
  [SALE_SAVING, 'pos_sale.sale_saving'],
  [HOLD_CANCEL_NOT_SAVED, 'pos_sale.hold_cancel_not_saved'],
  [HOLD_CANCEL_UNFINISHED, 'pos_sale.hold_cancel_unfinished'],
  [HOLD_RELEASE_UNCONFIRMED, 'pos_sale.hold_release_unconfirmed'],
  [HOLD_RELEASE_NOT_SAVED, 'pos_sale.hold_release_not_saved'],
  [REGISTER_CLOSING, 'pos_sale.register_closing'],
  [PAYMENT_IN_MOTION, 'pos_sale.payment_in_motion'],
  [SERVER_LEG_BEFORE_UPDATE, 'pos_sale.server_leg_before_update'],
  [RESTART_PAYMENT_UNCHECKED, 'pos_sale.restart_payment_unchecked'],
  [RESTART_LEG_UNCHECKED, 'pos_sale.restart_leg_unchecked'],
  [PAYMENT_NOT_RELEASABLE, 'pos_sale.payment_not_releasable'],
  [RELEASE_NEEDS_REASON, 'pos_sale.release_needs_reason'],
  [RESTART_RELEASE_NOT_RECORDED, 'pos_sale.restart_release_not_recorded'],
  [RESTART_REVERSAL_NOT_RECORDED, 'pos_sale.restart_reversal_not_recorded'],
  [RESTART_LOOKUP_FIRST, 'pos_sale.restart_lookup_first'],
  [SERVER_AMOUNT_OVER, 'pos_sale.server_amount_over'],
  [RESTART_AMOUNT_NOT_RECORDED, 'pos_sale.restart_amount_not_recorded'],
  [RESTART_CHECK_PAYMENT, 'pos_sale.restart_check_payment'],
  [PARTIAL_UNRESOLVED, 'pos_sale.partial_unresolved'],
  [SALE_PARTLY_PAID, 'pos_sale.sale_partly_paid'],
  [SALE_CARD_IN_PROGRESS, 'pos_sale.sale_card_in_progress'],
  [SALE_IN_TENDER, 'pos_sale.sale_in_tender'],
  [SALE_HAS_PAYMENT, 'pos_sale.sale_has_payment'],
  [REOPENED_SALE_HAS_PAYMENT, 'pos_sale.reopened_sale_has_payment'],
  [REOPEN_LAST_LINE, 'pos_sale.reopen_last_line'],
  [REOPEN_COUPON_LINES, 'pos_sale.reopen_coupon_lines'],
  [REOPEN_SERVER_LEG, 'pos_sale.reopen_server_leg'],
  [REOPEN_LEG_NOT_REFUNDABLE, 'pos_sale.reopen_leg_not_refundable'],
  [REOPEN_DISCARD_PAY_BACK, 'pos_sale.reopen_discard_pay_back'],
  [REOPEN_DISCARD_PAY_BACK_UNAVAILABLE, 'pos_sale.reopen_discard_pay_back_unavailable'],
  [DISCARD_SERVER_LEG, 'pos_sale.discard_server_leg'],
  [DISCARD_PAY_BACK_DONE, 'pos_sale.discard_pay_back_done'],
  [DISCARD_PAY_BACK_FAILED, 'pos_sale.discard_pay_back_failed'],
  [REOPEN_SESSION_CLOSED, 'pos_sale.reopen_session_closed'],
  [REOPEN_PAYMENT_NO_SESSION, 'pos_sale.reopen_payment_no_session'],
  [REOPEN_ROUNDING_CHANGED, 'pos_sale.reopen_rounding_changed'],
  [REOPEN_LINE_STILL_SOLD, 'pos_sale.reopen_line_still_sold'],
  [PAYMENT_TAKEN, 'pos_sale.payment_taken'],
  [CARD_PAYMENT_ON_READER, 'pos_sale.card_payment_on_reader'],
  [NOTHING_DUE, 'pos_sale.nothing_due'],
  [NOTHING_TO_ROUND_AGAINST, 'pos_sale.nothing_to_round_against'],
  [SALE_FINISHED, 'pos_sale.sale_finished'],
  [SALE_FINISHED_ELSEWHERE, 'pos_sale.finished_elsewhere'],
  [SALE_FINISHED_ELSEWHERE_PAID, 'pos_sale.finished_elsewhere_paid'],
  [SALE_FINISHED_ELSEWHERE_READER, 'pos_sale.finished_elsewhere_reader'],
  [SALE_FINISHED_ELSEWHERE_IN_MOTION, 'pos_sale.finished_elsewhere_in_motion'],
  [SALE_FINISHED_ELSEWHERE_OPEN, 'pos_sale.finished_elsewhere_open'],
  [SALE_FINISHED_ELSEWHERE_NOT_TAKEN, 'pos_sale.finished_elsewhere_not_taken'],
  [SALE_FINISHED_ELSEWHERE_STORE_ORDER, 'pos_sale.sale_finished_elsewhere_store_order'],
  [COUPONS_REPRICING, 'pos_sale.coupons_repricing'],
  [COUPON_CARRIED, 'pos_sale.coupon_carried'],
  [COUPON_CARRY_STALE, 'pos_sale.coupon_carry_stale'],
  [TENDER_GATE_FAILED, 'pos_sale.tender_gate_failed'],
  [TENDER_SALE_CHANGED, 'pos_sale.tender_sale_changed'],
  [TENDER_GATE_NOT_ASKED, 'pos_sale.tender_gate_not_asked'],
  [CUSTOMER_RETAX_REFUSED, 'pos_sale.customer_retax_refused'],
  [ADDRESS_CHANGE_REFUSED, 'pos_sale.address_change_refused'],
  [TAX_IDS_CHANGE_REFUSED, 'pos_sale.tax_ids_change_refused'],
  [TAX_EXEMPT_UNAVAILABLE, 'pos_sale.tax_exempt_unavailable'],
  [TAX_EXEMPT_PAYMENT_TAKEN, 'pos_sale.tax_exempt_payment_taken'],
  [TAX_EXEMPT_LOCKED, 'pos_sale.tax_exempt_locked'],
  [TAX_EXEMPT_COUPONS, 'pos_sale.tax_exempt_coupons'],
  [TAX_EXEMPT_CONVERTED_LINE, 'pos_sale.tax_exempt_converted_line'],
  [TAX_EXEMPT_REMOVED, 'pos_sale.tax_exempt_removed'],
  [TAX_EXEMPT_REASON_NEEDS_TEXT, 'pos_sale.tax_exempt_reason_needs_text'],
  [TAX_EXEMPT_REASON_NOT_EXEMPT, 'pos_sale.tax_exempt_reason_not_exempt'],
  [TAX_EXEMPT_REASON_UNAVAILABLE, 'pos_sale.tax_exempt_reason_unavailable'],
  [TAX_EXEMPT_REASON_LOCKED, 'pos_sale.tax_exempt_reason_locked'],
  [TAX_EXEMPT_REASON_REMOVED, 'pos_sale.tax_exempt_reason_removed'],
  [TAX_EXEMPT_REASON_REQUIRED, 'pos_sale.tax_exempt_reason_required'],
  [TAX_EXEMPT_REASON_NOT_SENDABLE, 'pos_sale.tax_exempt_reason_not_sendable'],
  [META_CHANGE_REFUSED, 'pos_sale.meta_change_refused'],
  [META_INVALID, 'pos_sale.meta_invalid'],
  [CUSTOM_FACT_REFUSED, 'pos_sale.custom_fact_refused'],
  [LINE_EDIT_REFUSED, 'pos_sale.line_edit_refused'],
  [INVALID_QUANTITY, 'pos_sale.invalid_quantity'],
  [SALE_BELOW_ZERO, 'pos_sale.sale_total_negative'],
  [RETURN_WITH_COUPON, 'pos_sale.return_with_coupon'],
  [COUPON_WITH_RETURN, 'pos_sale.coupon_with_return'],
  [RETURN_LINES_UNAVAILABLE, 'pos_sale.return_lines_unavailable'],
  [RESTORE_STALE, 'pos_sale.restore_stale'],
  // ADR-102 slice 2b1: the refusals the other pos files export.
  [SPLIT_FIXED_DISCOUNT, 'pos_sale.split_fixed_discount'],
  [SPLIT_PART_QUANTITY, 'pos_sale.split_part_quantity'],
  [PART_QUANTITY_COUPONS, 'pos_sale.part_quantity_coupons'],
  [PARKED_PAYMENT_IN_MOTION, 'pos_sale.parked_payment_in_motion'],
  [PARKED_PAYMENT_ENTERED, 'pos_sale.parked_payment_entered'],
  [PARKED_SALE_SAVING, 'pos_sale.parked_sale_saving'],
  [PARKED_SALE_SAVING_CASH, 'pos_sale.parked_sale_saving_cash'],
  [PARKED_DISCARD_NEEDS_APPROVAL, 'pos_sale.parked_discard_needs_approval'],
  [PARKED_SALE_DISCARDED, 'pos_sale.parked_sale_discarded'],
  [PARKED_SALE_SETTINGS_CHANGED, 'pos_sale.parked_sale_settings_changed'],
  [PARKED_SALE_SETTINGS_CHANGED_DISCARD, 'pos_sale.parked_sale_settings_changed_discard'],
  [PARKED_PENDING_SETTINGS_CHANGED, 'pos_sale.parked_pending_settings_changed'],
  [SALE_SETTLE_ONLY, 'pos_sale.sale_settle_only'],
  [SALE_SETTLE_ONLY_PARK, 'pos_sale.sale_settle_only_park'],
  [ACTIVE_SALE_HAS_PAYMENT, 'pos_sale.active_sale_has_payment'],
  [TAX_IDS_INVALID, 'pos_sale.tax_ids_invalid'],
  [AFTER_CLOSE_PAYMENTS_CHANGED, 'pos_sale.after_close_payments_changed'],
  [UPDATE_UNSENDABLE_MESSAGE, 'pos_sale.update_unsendable_message'],
  [TAX_EXEMPT_REOPEN_REFUSED, 'pos_sale.tax_exempt_reopen_refused'],
  [REOPENED_NOT_LOADED, 'pos_sale.reopened_not_loaded'],
  [STORE_ORDER_OPEN_HERE, 'pos_sale.store_order_open_here'],
  [REOPEN_TAX_IDS_DROPPED, 'pos_sale.reopen_tax_ids_dropped'],
  [ADDRESS_ZONE_UNKNOWN, 'pos_sale.address_zone_unknown'],
  [COUPONS_UNSUPPORTED, 'pos_sale.coupons_unsupported'],
  [COUPONS_NEED_CONNECTION, 'pos_sale.coupons_need_connection'],
  // ADR-102 slice 2b2: applyCoupon's own refusals.
  [COUPON_CODE_EMPTY, 'pos_sale.coupon_code_empty'],
  [COUPON_SALE_CHANGED, 'pos_sale.coupon_sale_changed'],
  // ADR-102 slice 5e: parsePrice and parseDiscount (sale/price-form.tsx, sale/discount-form.tsx).
  ['Enter a price.', 'pos_cart.enter_price'],
  ['Enter a number.', 'pos_cart.enter_number'],
  ['Enter a price of 0 or more.', 'pos_cart.enter_price_min'],
  ['Use a whole amount.', 'pos_cart.whole_amount'],
  [NUMBER_TOO_LARGE, 'pos_cart.number_too_large'],
  [READ_AS_SCAN, 'pos_cart.read_as_scan'],
  [READ_AS_SCAN_CHECK, 'pos_checkout.read_as_scan'],
  ['Enter a discount.', 'pos_cart.enter_discount'],
  ['Enter a discount above 0.', 'pos_cart.enter_discount_min'],
  ['A percentage can be at most 100.', 'pos_cart.percentage_max'],
]);

/** The text after the no-label leg refusal's default label: `reopenLegNotRefundable(title)` ends with it. */
const LEG_TAIL = REOPEN_LEG_NOT_REFUNDABLE.slice('This payment method'.length);
/** The discard pay-back's no-label leg refusal (`discardLegNotRefundable()`), and the text after its default label. */
const DISCARD_LEG_NOT_REFUNDABLE = discardLegNotRefundable();
const DISCARD_TAIL = DISCARD_LEG_NOT_REFUNDABLE.slice('This payment method'.length);
/** The fixed text of `parkedTotalChanged`: before, between and after its two amounts. */
const [TOTAL_HEAD, TOTAL_MIDDLE, TOTAL_TAIL] = parkedTotalChanged('\0', '\0').split('\0');
const [ENTERED_HEAD, ENTERED_TAIL] = enteredNotCompleted('\0').split('\0');
const [MORE_HEAD, MORE_TAIL] = enteredMoreThanDue('\0').split('\0');

/** The overpaid refusals (#3215) around their amount and method: each starts with OVERPAID_HEAD and the amount. */
const SLOT = '{}';
const [OVERPAID_HEAD, READER_TAIL] = overpaidOnReader(SLOT).split(SLOT);
const tailOf = (sentence: (amount: string) => string) => sentence(SLOT).split(SLOT)[1];
const OVERPAID_TAILS = [[READER_TAIL, 'pos_sale.overpaid_on_reader'], [tailOf(overpaidSessionClosed), 'pos_sale.overpaid_session_closed'],
  [tailOf(overpaidLateSale), 'pos_sale.overpaid_late_sale'],
  [tailOf(overpaidCaptured), 'pos_sale.overpaid_captured'], [tailOf(overpaidNewPayment), 'pos_sale.overpaid_new_payment'],
  [tailOf((amount) => overpaidNotRefundable(amount)), 'pos_sale.overpaid_not_refundable']];
const [, NO_REFUND_MIDDLE, NO_REFUND_END] = overpaidNotRefundable(SLOT, SLOT).split(SLOT);
function overpaidText(t: ReturnType<typeof useT>, error: string): string | undefined {
  if (!error.startsWith(OVERPAID_HEAD)) return undefined;
  const rest = error.slice(OVERPAID_HEAD.length);
  for (const [tail, key] of OVERPAID_TAILS) {
    if (rest.endsWith(tail)) return t(key, { amount: rest.slice(0, -tail.length) });
  }
  const middle = rest.indexOf(NO_REFUND_MIDDLE);
  return middle >= 0 && rest.endsWith(NO_REFUND_END)
    ? t('pos_sale.overpaid_not_refundable_method', { amount: rest.slice(0, middle), method: rest.slice(middle + NO_REFUND_MIDDLE.length, -NO_REFUND_END.length) }) : undefined;
}

/** The sale's error as the cashier reads it: a core refusal with a catalogue key is translated; any other shows as given. */
export function saleErrorText(t: ReturnType<typeof useT>, error: string): string {
  // Each no-label leg refusal matches exactly before its labelled tail; the two tails differ, so no text matches both.
  const key = KEYS.get(error);
  if (key) return t(key);
  const decimals = /^Use at most (\d+) decimal places\.$/.exec(error);
  if (decimals) return t('pos_cart.max_decimals', { digits: Number(decimals[1]) });
  if (error === DISCARD_LEG_NOT_REFUNDABLE) return t('pos_sale.discard_leg_not_refundable');
  if (error.endsWith(LEG_TAIL)) return t('pos_sale.reopen_leg_not_refundable_method', { method: error.slice(0, -LEG_TAIL.length) });
  if (error.endsWith(DISCARD_TAIL)) return t('pos_sale.discard_leg_not_refundable_method', { method: error.slice(0, -DISCARD_TAIL.length) });
  // Behind another message the sentence does not start the text, so the whole shows as given.
  if (error.startsWith(ENTERED_HEAD) && error.endsWith(ENTERED_TAIL)) return t('pos_sale.entered_not_completed', { amount: error.slice(ENTERED_HEAD.length, -ENTERED_TAIL.length) });
  if (error.startsWith(MORE_HEAD) && error.endsWith(MORE_TAIL)) return t('pos_sale.entered_more_than_due', { amount: error.slice(MORE_HEAD.length, -MORE_TAIL.length) });
  if (error.startsWith(TOTAL_HEAD) && error.endsWith(TOTAL_TAIL)) {
    const [from, to] = error.slice(TOTAL_HEAD.length, -TOTAL_TAIL.length).split(TOTAL_MIDDLE);
    if (to !== undefined) return t('pos_sale.parked_total_changed', { from, to });
  }
  return overpaidText(t, error) ?? error;
}
