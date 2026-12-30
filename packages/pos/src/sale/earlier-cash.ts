export const EARLIER_CASH_NEEDS_RECORD = "This cash was taken in an earlier session. Cancel it from the payment's own Cancel button, so that giving it back is recorded.";
export const EARLIER_CASH_NOT_SET_UP = "This cash was taken in an earlier session, and this till can't record giving it back. Finish the sale and refund it instead.";
export const EARLIER_CASH_STILL_OPEN = "This cash was taken in a register session that is still open. Close that session first, or give the cash back there.";
export const EARLIER_CASH_OTHER_REGISTER = "This cash was taken on another register. Give it back there, or close that register first.";
export const EARLIER_CASH_UNKNOWN_SESSION = "This till doesn't know the session that took this cash. Finish the sale and refund it instead.";
export const EARLIER_CASH_NO_SESSION = "Giving this cash back is recorded as paid out in the open register session, and no session is open here now. Open the register, or go back from the count, first.";
export const EARLIER_CASH_CLOSING = "This till doesn't have the close of the session that took this cash yet, so giving it back can't be recorded. Don't hand out the cash. Try again in a moment. If that doesn't help, finish the sale and refund it instead.";
export const EARLIER_CASH_UNPROVEN = "The till can't tell yet whether cash on this sale was already given back. Don't hand out any cash. Try again in a moment.";
export const EARLIER_CASH_SALE_FINISHED = "This sale was already finished, and its order holds this payment, so nothing was cancelled, and this copy can't be completed. To give the cash back, refund the order.";
export const EARLIER_CASH_SETTLE_ONLY = "This cash was taken in an earlier session, and this till can't record giving it back. The store's settings changed since, so the sale can't be completed here either. Park the sale.";
export const EARLIER_CASH_NOT_RECORDED = "Giving the cash back could not be recorded, so the payment was not cancelled. Don't hand out the cash. Try again.";
export const EARLIER_CASH_ALREADY_RETURNED = "A cash payment on this sale was already given back and recorded as paid out, so it was taken off the sale. Check what is still due.";
export type EarlierCash = {
  /** `takenIn` is the payment's session; a payment taken with none passes its `noSessionRegisterId` instead (#3517). */
  returnEarlierCash(input: { saleId: string; paymentId: string; takenIn?: string; noSessionRegisterId?: string; takenAt?: string; amountMinor: number; reason: string }): Promise<'recorded' | 'same_session' | 'still_open' | 'other_register' | 'unknown_session' | 'closing' | 'nothing_to_record' | 'unproven' | 'sale_finished'>;
  earlierCashReturned(paymentId: string): Promise<boolean>;
  sessionsOff(): boolean;
  /** Whether a closing report of the register that took this cash with no session has named it. Without it, such cash is voided with no pay-out. */
  noSessionCash?(input: { paymentId: string; noSessionRegisterId: string; takenAt?: string }): Promise<'named' | 'closing' | 'not_named' | 'other_register'>;
};
