import { type EarlierCash, EARLIER_CASH_NEEDS_RECORD, EARLIER_CASH_NOT_SET_UP, EARLIER_CASH_STILL_OPEN, EARLIER_CASH_OTHER_REGISTER, EARLIER_CASH_UNKNOWN_SESSION, EARLIER_CASH_NO_SESSION, EARLIER_CASH_NOT_RECORDED, EARLIER_CASH_ALREADY_RETURNED, EARLIER_CASH_CLOSING, EARLIER_CASH_UNPROVEN, EARLIER_CASH_SALE_FINISHED, EARLIER_CASH_SETTLE_ONLY } from './earlier-cash';
export * from './earlier-cash';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RxCollection, RxDocument } from 'rxdb';
import { distinctUntilChanged, map, of, switchMap, type Observable } from 'rxjs';
import type { CustomerAddress, CustomerTaxId, PaymentRounding, ProductTraits, ServerCapabilities, StockLevel, StoreSettings, woocommerceTax } from '@tallyui/core';
import { defaultPaymentMethods, ORDER_META_KEY_MAX, ORDER_META_MAX, resolvePrice, useFormatMoney, wireMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { capturedMinor, countsTowardPaid, inMotionMinor, isInMotion, legCaptureMode, legStatus, takenLeg, tillCanVoidLeg } from '../tender/payment-legs';
import { heldUnitsByLine, unpaidUnitsByLine } from '../tender/split-units';
import { createOrderBuilder, writeOrderDraft, restoreOrderDraft, type ChargeInput, type ChargeLine, type LineItem, type OrderBuilder, type CustomerSummary, type Discount, type Order, type SentOrder } from '../order';
import type { SaleAddresses, SaleAddressSource, SaleTaxInput } from '../order';
import { saleAddresses, sameAddresses } from '../order/sale-addresses';
import { STORE_ORDER_REBUILD_REFUSALS } from '../order/from-store-order';
import { DisplayFiguresError, holdsCoupon, isLiveLeg, takenWhere } from '../order/order-builder';
import { isReturnQuantity, isValidQuantity } from '../order/quantity';
import { discountsRemovedOf, enteredPaymentOf, type DiscountsRemoved, type EnteredPayment } from '../order/order-drafts';
import { demoteLiveDraft, discardedRecord, isCartCopy, mountedLiveDraft, openRecord, draftKeeps, draftNeedsDiscardApproval, liveRecord, markDraftFinished, markDraftTaken, outsideSessionLegs, paidDraftMoved, PARKED_PENDING_SETTINGS_CHANGED, PARKED_SALE_DISCARDED, PARKED_SALE_SAVING, PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, restoreSettleOnly, sessionTakenLegs, storePaidTotalMoved, unfinishedRecord, type RestartLegs, type UnfinishedRecord } from '../order/order-drafts';
import { hasUnresolvedPartial, type CashRounding, type Payment } from '../order/types';
import { cleanTaxIds, TAX_IDS_INVALID } from '../order/tax-ids';
import { patchSale } from '../order/tax-exempt';
import { normalizeTaxExemptReason } from '../order/tax-exempt-reason';
import { collectTerminalLeg as collectTerminalLegOf, settleTerminalLeg as settleTerminalLegOf, type CollectTerminalLegInput, type SettleTerminalLegInput, type TerminalLegResult } from '../payment-driver/collect-terminal-leg';
import { PAYMENT_STATE_UNKNOWN, PaymentStateUnknownError } from '../payment-driver/payment-state-unknown';
import { resolvePartialLeg as resolvePartialLegOf, type ResolvePartialLegResult } from '../payment-driver/resolve-partial-leg';
import type { PaymentDriver } from '../payment-driver/types';
import { driverForMethod, type PaymentDriverRegistry } from '../payment-driver/registry';
import { finalizeOrder, payBackSessionOf, uuidv7, type PosOrder } from '../pos-order';
import { REOPENABLE_CODES } from '../pos-order/reopen';
import { isUuid } from '../pos-order/uuidv7';
import { AFTER_CLOSE_PAYMENTS_CHANGED, afterCloseChanged, changeOverCash, MESSAGE_NAME_MAX, referenceError, referenceReason, withSentForm } from '../pos-order/finalize';
import { CUSTOM_LINE_FACTS_ORDER_CREATE_VERSION, CUSTOMER_REFUSALS, customerRefusal, cutText, sendable, PAYLOAD_STRING_MAX, TAX_EXEMPT_REASON_ORDER_CREATE_VERSION, UNTAXED_ADDRESS_ORDER_CREATE_VERSION } from '../pos-order/command';
import { ADDRESS_ZONE_UNKNOWN, addressTenderRefusal } from './address-zone';
import { goneClearHeld, goneLineWayOut, goneMarksToClear } from './gone-line';
import { discardedWithPayBack, payBackDescriptor, payBackPlan, newPaymentFirst, planDiscardPayBack, markPayBackCuts, reworkCashRounding, sameRoundings, type PayBackCut } from '../pos-order/pay-back';
import { cashVoidRefusal, nearestPayableCash, remainderEntriesMinor, roundedPickTarget, roundedRemainder, settlesAtRoundedDue, writeOffLeg } from '../tender/cash-rounding';
import { useTax, type SaleTaxContext, type SaleTaxLocation, type TaxContext } from '../tax';
import { recordRegisterFact, stampSession, type RegisterSessionCollection } from '../register';
import { isRegisterClosing, REGISTER_CLOSING } from '../register/closing';
import { readSession, RegisterSessionClosedError, RegisterSessionRequiredError } from '../register/session-store';
import { cashToReturnMinor } from '../tender/cash-to-return';
import { readFresh, watchFresh } from '../rxdb';
import { createLogger } from '../logging';
import type { CatalogueEntry } from './catalogue';
import { addEntryToCart, assertForSale, CartError, entryLineName } from './cart';
import { endCompletionHold, finishedCopies, isLeft, lateTaken, lateTakenKey, leftSalesOf, markLeft, mountedSales, mountedSalesChanged, paymentMadeFrom, registerCompletion, registerLastWrite, resumedSales, runningCompletions, runningLastWrites, sameDrafts, seenFinished, toldCopies, unmarkLeft } from './mounted-sales';
import { heldByStoredOrder, paymentsToGiveBack, unheldPayments } from '../order/own-payments';
import { useSuccessors } from './use-finished-elsewhere';
import { stockRefusal, stockWarning } from './stock-guard';
import { productCategories } from '../product/categories';
import { asCouponRefusal, COUPONS_UNSUPPORTED, type CouponRefusal, type SaleDiscountCodes, type SaleDiscountState } from './discount-codes';

/** Logs a throw from onSaleCompleted for a confirmed pending completion newSale() has abandoned (Continue): nothing else would ever surface it. */
export const saleLogger = createLogger('sale');

export type SaleStage = { kind: 'cart' } | { kind: 'tender'; method: 'cash' | 'external' }
  | { kind: 'receipt'; order: SentOrder; posOrder: PosOrder };
/** An event, not a state: seq grows by one on every warning so a host can show each one once. */
export type SaleWarning = { kind: 'backorder'; name: string; seq: number };
export type SalePaidBack = { currency: string; totalMinor: number; refunds: { minor: number; method?: string; atProvider?: true }[]; seq: number };
/** TallyUI finalizeOrder's refusal below order.create v2 (c19a203), shown when the discount is applied; finalize stays the backstop. */
export const DISCOUNTS_UNSUPPORTED = 'finalize: discounts are not supported by the server yet (order.create v2)';
/** Every sale change refuses with this while a completion is pending (see `complete()`). */
export const SALE_SAVING = 'This sale is being saved. Retry to finish it.';
export const HOLD_CANCEL_NOT_SAVED = "The card payment was cancelled, but the till couldn't save that. Press Cancel payment again.";
/** #1905: complete() refuses while a capture-barred leg still counts as captured; the cancel of that card payment has not finished. */
export const HOLD_CANCEL_UNFINISHED = "This card payment's cancel didn't finish. Press Cancel payment again before completing the sale.";
/** #1980: local release requires this hold's last provider cancel to have answered unknown_payment. */
export const HOLD_RELEASE_UNCONFIRMED = 'Press Cancel payment again before you release this card payment.';
/** #1980: the till could not save the local release of a reopened hold. */
export const HOLD_RELEASE_NOT_SAVED = "The till couldn't save the release of this card payment. Nothing was cancelled with the card provider. Press Release payment again.";
export type CancelReopenedHoldResult = { outcome: 'cancelled' } | { outcome: 'provider'; reason: string } | { outcome: 'refused'; error: string };

function isReopenedHold(leg?: Payment): leg is Payment & { paymentIntentId: string } {
  return !!(leg?.reopened && leg.captureMode === 'server' && leg.paymentIntentId);
}
/** `complete`, `park` and `resume` refuse with this while a close for the sale's register is in flight (#1275). */
export { REGISTER_CLOSING };
export const PAYMENT_IN_MOTION = 'Finish or void the payment in progress before completing the sale';
/** A pre-6.11 server card leg can't be sent (#1799, desk 4 Dec 2026). */
export const SERVER_LEG_BEFORE_UPDATE = "This card payment was taken before an update and can't be sent with this sale. Refund it with the card provider, then void it here and take the card again.";
/** A held server card leg (ruling B, H2/H3): its outcome is unknown. The host shows this next to Check payment and Void. */
export const SERVER_LEG_UNKNOWN = "Check this card payment before you void it or take payment again. If the customer was charged, refund it with the card provider.";
export const RESTART_PAYMENT_UNCHECKED = "This card payment was taken before the till restarted and hasn't been checked with the store yet. Check it before you complete the sale.";
export const RESTART_LEG_UNCHECKED = "This card payment couldn't be checked after the till restarted. Look for it in the store's payments before you release it. If the customer was charged, refund it with the card provider first.";
export const RESTART_RELEASE_NOT_RECORDED = "The release couldn't be recorded, so the card payment is still here. Try again.";
export const PAYMENT_NOT_RELEASABLE = 'This payment changed or is still being taken, so it was not released. Look at it again.';
export const RELEASE_NEEDS_REASON = 'Type what the card provider shows before you release this payment.';
export const PAYMENT_RELEASE_NOT_RECORDED = "The release couldn't be recorded, so the card payment is still here. Try again.";
export const RESTART_LOOKUP_FIRST = 'Check this card payment with the store before you release it.';
export const RESTART_CHECK_PAYMENT = "This card payment was taken before the till restarted and hasn't been checked with the store yet. Press Check payment on it before you complete the sale.";
export const SERVER_AMOUNT_OVER = "The store took more on a card payment than this sale needs, and the till can't give that back as cash. Refund the card payment with the card provider, release it here, then take the right amount.";
export const RESTART_AMOUNT_NOT_RECORDED = "The store has this card payment at a different amount, but the till couldn't record that, so it still shows the old amount. Check the payment again.";
export const RESTART_REVERSAL_NOT_RECORDED = "The card payment was declined, but the till couldn't record that, so it still shows as paid. Try again.";
const noRestartLegs: RestartLegs = { recheck: [], unknown: [] };
function restartLegsOf(payments: readonly Payment[], listed: RestartLegs | undefined, lookup: false | ((leg: Payment) => boolean), kept?: RestartLegs): RestartLegs {
  const recheck = new Set<string>(), unknown = new Set<string>();
  for (const leg of payments) {
    if (leg.captureMode !== 'server' || leg.locked || leg.reopened || leg.partial) continue;
    if (legStatus(leg) === 'captured' && (leg.paymentIntentId || (!!lookup && isUuid(leg.id))) && (!listed || listed.recheck.includes(leg.id))) recheck.add(leg.id);
    if (legStatus(leg) === 'pending' && (leg.paymentIntentId ? !!lookup && lookup(leg) && !!(listed ?? kept)?.unknown.includes(leg.id) : !listed || listed.unknown.includes(leg.id))) unknown.add(leg.id);
  }
  return { recheck: [...recheck], unknown: [...unknown] };
}
/** A captured server-capture leg whose id is not a UUID: taken before 6.11, so the store can't match it (#1799). */
function legacyServerLeg(payment: Payment) {
  return payment.captureMode === 'server' && legStatus(payment) === 'captured' && !isUuid(payment.id);
}
export const PARTIAL_UNRESOLVED = 'The reader took a different amount on this payment. Void or refund what it took before trying again.';
/**
 * `closeSale()` refuses a sale whose legs took money (u19), and `switchSale()` one with no lines, fees or shipping that holds a taken
 * payment. `switchSale()` parks any other partly paid sale with its legs, as v2 does: its draft opens again in the cart, `startTender`
 * keeps the taken legs (ADR-072 d3) and `resume` keeps its parked coupons (ADR-077 d3).
 */
export const SALE_PARTLY_PAID = 'This sale is partly paid. Take the rest of the payment or void the paid legs first.';
/** newSale refuses with this while an unlocked payment leg is pending or authorized. */
export const SALE_CARD_IN_PROGRESS = 'A card payment is still in progress. Finish or cancel it before starting a new sale.';
export const SALE_IN_TENDER = 'Finish or cancel the payment before switching sales';
export { PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, PARKED_PENDING_SETTINGS_CHANGED };
/** While a payment is in motion on a settle-only sale, it can be checked, cancelled or voided. */
export const SALE_SETTLE_ONLY = "The store's settings changed since this sale was parked, so it can't be completed here. Check or cancel the payment in progress, then park the sale.";
/** The same refusal once no payment is in motion any more: parking is all that is left. */
export const SALE_SETTLE_ONLY_PARK = "The store's settings changed since this sale was parked, so it can't be completed here. Park the sale.";
/** What every refused change of a settle-only sale says. */
export function settleOnlySentence(order: Pick<Order, 'payments'>): string {
  return order.payments.some(isInMotion) ? SALE_SETTLE_ONLY : SALE_SETTLE_ONLY_PARK;
}
/** #3203: `resume` says this of a sale that holds only the store's payments and opens at another total; both amounts as the screen writes them. */
export function parkedTotalChanged(from: string, to: string): string {
  return `The total of this sale was ${from} when it was parked. It is now ${to}.`;
}
export function enteredNotCompleted(amount: string) {
  return `A payment of ${amount} was entered on this sale but never completed. Check whether it was taken before you take payment again.`;
}
export function enteredMoreThanDue(amount: string) {
  return `The payment of ${amount} is more than is due on this sale now. If it was taken, refund it where it was taken, then choose It was not taken.`;
}
/**
 * Line and total changes refuse with this while a till leg is live, as v2's resolveStage stills the cart (tally-woo 11c).
 * "Cancel the payment" names the leg's button, `pos_checkout.cancel_payment` ("Cancel payment") in packages/components.
 */
export const SALE_HAS_PAYMENT = 'A payment was taken on this sale. Cancel the payment before changing the sale.';
/** In place of SALE_HAS_PAYMENT when every live payment came with the reopening and none has a Cancel payment (#3687). */
export const REOPENED_SALE_HAS_PAYMENT = "The payment on this sale was taken before it was reopened and can't be cancelled here. Finish the sale or park it.";
/** Desk ruling Q3: a pay-back needs a remaining item and a positive total. */
export const REOPEN_LAST_LINE = "This is the last item left to pay for, so it can't be removed. Ask a manager to settle this sale.";
/** Desk ruling Q4: the coupon must be dropped at reopen. */
export const REOPEN_COUPON_LINES = "This sale has a coupon, so items can't be removed. Reopen it without the coupon first.";
/** Desk ruling D6: a reader payment cannot be cut. */
export const REOPEN_SERVER_LEG = "The refund would come out of a card payment taken on the reader, which can't be part-refunded here. Ask a manager.";
/** The method-labelled form (desk copy, 5 Dec 2026): `{method}` is the leg's descriptor `title`, else "This payment method". */
export function reopenLegNotRefundable(methodTitle?: string): string {
  return `${methodTitle?.trim() ? methodTitle.trim() : 'This payment method'} can't give a part refund, so this item can't be removed. Ask a manager.`;
}
/** Desk ruling D6, the no-label form for comparison and export. */
export const REOPEN_LEG_NOT_REFUNDABLE = reopenLegNotRefundable();
/** #1895 (desk D1, 6 Dec 2026): closeSale on a paid reopened sale whose way out is discard. */
export const REOPEN_DISCARD_PAY_BACK = 'This sale was paid. Pay the customer back to discard it.';
export const REOPEN_DISCARD_PAY_BACK_UNAVAILABLE = 'This sale can only be discarded with a pay-back when every item on it can no longer be sold, or it carries a coupon.';
export const DISCARD_SERVER_LEG = "This sale was paid on the card reader, so it can't be paid back here. Ask a manager.";
/** Desk D3 copy: `{method}` is the leg's descriptor title, else "This payment method". */
export function discardLegNotRefundable(methodTitle?: string): string {
  return `${methodTitle?.trim() || 'This payment method'} can't be refunded from the till. Ask a manager.`;
}
export const DISCARD_PAY_BACK_DONE = 'This sale was already paid back or completed. Nothing was changed.';
export const PARKED_SALE_UNCHECKED = "The till couldn't check whether this sale was already finished, so it was not opened. Try again.";
export const SALE_UNCHECKED = "The till couldn't check whether this sale was already finished, so it was not completed. Try again.";
/** A copy of a reopened sale that another order already finished: `complete()` and `resume()` clear it with this. */
export const SALE_FINISHED_ELSEWHERE = 'This sale was already finished as another order, which holds its payment. This copy was cleared.';
/** As SALE_FINISHED_ELSEWHERE, but a payment was taken on this copy too: `complete()` refuses with this and changes nothing. */
export const SALE_FINISHED_ELSEWHERE_PAID = 'This sale was already finished as another order. Give back the payment taken here, then park this sale and resume it to clear it.';
/** As SALE_FINISHED_ELSEWHERE_PAID, when a payment taken on this copy is one the till cannot give back (`tillCanVoidLeg`). */
export const SALE_FINISHED_ELSEWHERE_READER = "This sale was already finished as another order. The payment taken here on the card reader can't be given back on this till. Park this sale and ask a manager.";
/** As SALE_FINISHED_ELSEWHERE, while a payment on this copy is in motion and the till can void it: voided, never finished. */
export const SALE_FINISHED_ELSEWHERE_IN_MOTION = "This sale was already finished as another order, so don't finish the payment in progress: the customer would pay twice. Void it, then park this sale and resume it to clear it.";
/** `finishedElsewhere` for a copy that holds nothing to give back: said before Complete, which clears such a copy and returns this only while a carried coupon is stale. */
export const SALE_FINISHED_ELSEWHERE_OPEN = 'This sale was already finished as another order, so take no payment here. Park this sale and resume it to clear it.';
/** `addTender()` and `setTender()` refuse with this while `finishedElsewhere` is set: nothing is recorded, so the till gives nothing back by itself. */
export const SALE_FINISHED_ELSEWHERE_NOT_TAKEN = 'This payment was not taken: this sale was already finished as another order. Hand back any cash, and reverse a card charged on a separate terminal on that terminal.';
/** `resume()` refuses a finished store order's copy with this when it holds captured money the finished order lacks, and nothing in motion. */
export const SALE_FINISHED_ELSEWHERE_STORE_ORDER = 'This sale was already finished, and it holds a payment the finished order does not have. Ask a manager to discard it and give that payment back.';
/** A refused order reopens under its own id, so a reopened sale can have been finished by another copy. So was one the register found finished. Never a store order. */
function canBeFinishedElsewhere(sale: Order) { return !sale.storeOrder && (sale.payments.some((leg) => leg.reopened === true) || finishedCopies.has(sale.id) || seenFinished.has(sale.id)); }
function mustAskOrders(sale: Order) { return canBeFinishedElsewhere(sale) || (!sale.storeOrder && resumedSales.has(sale.id)); }
/** A payment the till itself started is not captured yet. */
function paymentInMotion(sale: Order) { return sale.payments.some((leg) => !leg.locked && isInMotion(leg)); }
/** No live payment but the reopened ones, which the successor holds. */
function holdsOnlyReopenedMoney(sale: Order) { return sale.payments.filter(isLiveLeg).every((leg) => leg.reopened === true); }
/** The till captured money for part of the sale. */
function partlyPaid(sale: Order) { return capturedMinor(sale.payments.filter((leg) => !leg.locked)) > 0 && sale.balanceDueMinor > 0; }
/** The stored orders that finished sale `saleId` under a new id of their own. */
async function successorsOf(orders: RxCollection<PosOrder>, saleId: string) {
  return (await readFresh(orders, { selector: { saleId } })).filter((row) => row.id !== saleId);
}
// Only for matching: a completed pre-fill was stamped on the stored order alone.
function unmatchedEntry(sale: Order, note: EnteredPayment, successors: readonly PosOrder[]) {
  const { paymentId: id, method, methodId, amountMinor } = note;
  const leg: Payment = { id, method, methodId, amountMinor, status: 'captured' };
  const matching = successors.filter(row => note.registerId === undefined || row.registerId === undefined || row.registerId === note.registerId);
  return paymentsToGiveBack([...sale.payments, leg], matching.flatMap(row => row.payments), paymentMadeFrom).includes(leg);
}
/** What the cashier is told while the copy holds a payment its successors do not hold, one in motion that the till can void first; null when it holds none. */
function giveBackSentence(sale: Order, successors: readonly PosOrder[]): string | null {
  const stored = successors.flatMap((order) => order.payments);
  if (sale.payments.some((leg) => !leg.locked && isInMotion(leg) && tillCanVoidLeg(leg) && !heldByStoredOrder(leg, stored))) return SALE_FINISHED_ELSEWHERE_IN_MOTION;
  const taken = paymentsToGiveBack(sale.payments, stored, paymentMadeFrom);
  if (!taken.length) return null;
  return taken.every(tillCanVoidLeg) ? SALE_FINISHED_ELSEWHERE_PAID : SALE_FINISHED_ELSEWHERE_READER;
}
export const DISCARD_PAY_BACK_FAILED = "The pay-back couldn't be saved, so nothing changed. Try again, or ask a manager.";
/** Desk ruling Q8: the order and its counting legs must share the open session. */
export const REOPEN_SESSION_CLOSED = "The register session this sale was paid in has closed, so it can't be paid back here. Ask a manager.";
/** The same refusal when a payment on the sale was taken while the till knew no open session: no session has closed on it. */
export const REOPEN_PAYMENT_NO_SESSION = "A payment on this sale was taken without a register session, so part of the sale can't be paid back here. Ask a manager.";
/** Desk ruling Q13 (5 Dec 2026): the till's cash rounding changed after a reopened sale was paid. */
export const REOPEN_ROUNDING_CHANGED = "The cash rounding on this till has changed since this sale was paid, so it can't be finished here. Ask a manager.";
/** #3215: a coupon_invalid or total_mismatch sale reopened with a lower total than was paid, when the difference can't be paid back. `amount` is written as money. */
export function overpaidOnReader(amount: string): string {
  return `The new total is ${amount} less than was paid, and that part can't come off a card payment on the reader. Cancel the card payment, then take the new total.`;
}
/** As overpaidOnReader; `{method}` is the blocking payment's descriptor title, else "this payment method". */
export function overpaidNotRefundable(amount: string, methodTitle?: string): string {
  return `The new total is ${amount} less than was paid, and ${methodTitle?.trim() || 'this payment method'} can't give a part refund. Discard this sale and pay the customer back, then ring it up again.`;
}
/** As overpaidOnReader, when a payment was taken in another session than the one the sale would finish in. */
export function overpaidSessionClosed(amount: string): string {
  return `The new total is ${amount} less than was paid. The register session it was paid in has closed, and that session's Z report already holds the payment. This sale can't be finished here. Ask a manager.`;
}
/** As overpaidSessionClosed, for a late sale: it was completed after its session closed, so that closure may not list it. */
export function overpaidLateSale(amount: string): string {
  return `The new total is ${amount} less than was paid. This sale was completed after its register session closed, so that session's Z report may not hold the payment. This sale can't be finished here. Ask a manager.`;
}
/** Which of the two the stored refused order gets. */
function overpaidOtherSession(refused: { sessionId?: string; lateSessionId?: string } | undefined, amount: string): string {
  return (refused?.lateSessionId !== undefined && refused.sessionId === undefined ? overpaidLateSale : overpaidSessionClosed)(amount);
}
/** As overpaidOnReader, once the provider answered that it already took every reader payment on the sale. */
export function overpaidCaptured(amount: string): string {
  return `The new total is ${amount} less than was paid, and the card payment on the reader is already taken, so it can't be cancelled. Discard this sale and have the card payment refunded, then ring it up again.`;
}
/** As overpaidOnReader, when a payment added after the reopen has to be given back first (`newPaymentFirst`). */
export function overpaidNewPayment(amount: string): string {
  return `The new total is ${amount} less than was paid, and a new payment was added. Give the new payment back first.`;
}
/** #1816: a reopened unknown_variant sale still has a line whose variant the store no longer sells. */
export const REOPEN_LINE_UNAVAILABLE = "An item on this sale is no longer sold. Remove it to finish the sale. If it can't be removed, ask a manager.";
/** #1843 (desk, 5 Dec 2026): the gone line can't come off this sale (it is the last line, or a coupon is carried). */
export const REOPEN_LINE_UNAVAILABLE_DISCARD = "An item on this sale is no longer sold by the store and can't be removed here. Discard this sale and refund the customer.";
/** #1843 case 3: a new payment turns off removing the gone line until it is cancelled. */
export const REOPEN_LINE_UNAVAILABLE_CANCEL = 'An item on this sale is no longer sold by the store. Cancel the new payment, then remove the item.';
/** #1816 (desk, 5 Dec 2026): on a reopened unknown_variant sale only a line marked `unavailable` can be removed. */
export const REOPEN_LINE_STILL_SOLD = 'Only an item the store no longer sells can be removed from this sale.';
/** removeTender refuses a taken leg with this: it is voided, never removed (ADR-072 d3, amended 2026-11-22). */
export const PAYMENT_TAKEN = 'This payment was taken. Void it instead of removing it.';
export const CARD_PAYMENT_ON_READER = 'This card payment is still on the reader. Finish or cancel it on the reader, then remove it.';
/** A cash addTender refuses with this when the balance less the legs in motion leaves nothing due (row 500). */
export const NOTHING_DUE = 'Nothing is left to pay: the payments on this sale already cover the total.';
/** ADR-094: a cash due that rounds to nothing is entered against the last leg counting toward paid; with none, there is nothing to round against. */
export const NOTHING_TO_ROUND_AGAINST = 'This sale rounds to nothing in cash: take it by another method.';
export const CASH_NOT_PAYABLE = 'Cash cannot pay that amount: take a whole number of the smallest cash step.';
export const CASH_WAITS_FOR_PAYMENT = 'Cash cannot pay that amount while another payment is in progress: finish that payment first.';
// order-payload-shape.ts accepts at most 16 cashRoundings entries; one stays free for the leg that settles the sale.
export const CASH_PICK_ENTRIES_MAX = 15;
export const CASH_PICK_LIMIT = 'Too many rounded cash payments on this sale: take the rest as one payment.';
// order-payload-shape.ts accepts at most 16 entries, so a non-pick cash leg may not add a 17th.
export const CASH_SETTLE_LIMIT = 'Too many rounded cash payments on this sale: take the rest by another method.';
/** voidTender's refusal for cashVoidRefusal's 'later_cash_rounding' (ADR-094 item 6); the components translate it as pos_checkout.void_later_cash_first. */
export const VOID_LATER_CASH_FIRST = 'Void the later cash payment first.';
/** Why voidTender would refuse a payment now (#1495); sale.voidRefusal returns it, and voidTender maps it to its error. */
export type VoidRefusal = 'sale_finished' | 'after_close' | 'leg_locked' | 'saving' | 'not_voidable' | 'later_cash_rounding' | 'partial_unresolved' | 'restart_unchecked' | 'restart_lookup_first' | 'earlier_session' | 'other_register';
/** On the receipt the finished sale refuses edits and re-tender with this; `add` starts the next sale instead (v2 #2861). */
export const SALE_FINISHED = 'This sale is finished. Start a new sale to change it.';
/** startTender and complete() refuse with this while the order's store-priced coupons are stale or being priced again (TallyUI#710). */
export const COUPONS_REPRICING = 'Coupon prices are being checked; try again in a moment';
/** applyCoupon's refusal of an empty code (after trimming). */
export const COUPON_CODE_EMPTY = 'Enter a coupon code';
/** applyCoupon's refusal when the sale was swapped or finished while its code was being looked up. */
export const COUPON_SALE_CHANGED = 'The sale changed while the coupon was being checked; apply it again';
/** Coupon changes refuse with this while a store-priced coupon is carried. */
export const COUPON_CARRIED = "The store refused this sale's coupon, so it is carried at the amount charged. Coupons can't be added or removed on this sale.";
/** Tender and completion refuse with this after a carried coupon's pricing basis changes. */
export const COUPON_CARRY_STALE = 'The sale changed after the store refused its coupon, so the amount carried for it no longer applies. Reopen the sale without the coupon to take payment.';
/** startTender refuses with this when the app's tenderGate rejects instead of answering. */
export const TENDER_GATE_FAILED = 'The checkout check failed, so the tender did not start';
/** 5.2 backlog F5: startTender shows this when a re-tax swapped the sale while the tender gate ran; the tender does not start. */
export const TENDER_SALE_CHANGED = 'The sale changed while the checkout check ran; start the payment again.';
/** #3653: addTender and setTender refuse with this on a payment screen that startTender opened without asking the app's tenderGate. */
export const TENDER_GATE_NOT_ASKED = 'Go back to the sale and start the payment again before you take more money.';
/** #722: setCustomer's refusal of a customer whose address moves the sale's rates once they can no longer change (tender, receipt, money live); interim until #759 re-taxes like v2. */
export const CUSTOMER_RETAX_REFUSED = 'This customer would change the tax on this sale. To use them, cancel the payment and change the customer in the cart, or start a new order.';
/** Desk Q7.4 (19 Nov): setAddresses' refusal once the sale left the cart or money is live; the address changes only in the cart. */
export const ADDRESS_CHANGE_REFUSED = 'The address can only change in the cart. Cancel the payment to change it, or start a new order.';
/** ADR-092 6a: setTaxIds' refusal once the sale left the cart or money is live; the tax ids change only in the cart. */
export const TAX_IDS_CHANGE_REFUSED = 'Tax ids can only change in the cart. Cancel the payment to change them, or start a new order.';
export { TAX_IDS_INVALID } from '../order/tax-ids';
export const TAX_EXEMPT_UNAVAILABLE = 'This store does not accept tax exempt sales.';
export const TAX_EXEMPT_PAYMENT_TAKEN = 'Tax exemption can only be turned on before a payment is taken.';
export const TAX_EXEMPT_LOCKED = 'Tax exemption cannot change on this sale.';
export const TAX_EXEMPT_COUPONS = 'This store cannot take a coupon on a tax exempt sale.';
export const TAX_EXEMPT_CONVERTED_LINE = 'Tax exemption is not available on a sale with a line priced in the other tax mode.';
export const TAX_EXEMPT_REMOVED = 'This sale was tax exempt, but this store no longer accepts tax exempt sales, so tax is charged again.';
export const TAX_EXEMPT_REASON_NEEDS_TEXT = 'Add the reason for the exemption, not only the certificate number.';
export const TAX_EXEMPT_REASON_NOT_EXEMPT = 'Turn on tax exemption before adding a reason.';
export const TAX_EXEMPT_REASON_UNAVAILABLE = 'This store does not take an exemption reason.';
export const TAX_EXEMPT_REASON_LOCKED = 'The exemption reason cannot change while a payment is in progress or after one is taken. Start a new order to change it.';
export const TAX_EXEMPT_REASON_REMOVED = 'This sale had an exemption reason, but this store no longer takes one, so the reason was removed.';
export const TAX_EXEMPT_REASON_REQUIRED = 'This store needs the reason for the tax exemption before payment.';
export const TAX_EXEMPT_REASON_NOT_SENDABLE = "This store needs the exemption reason, but this sale's coupon cannot carry it. Remove the coupon or turn off tax exemption before payment.";
/** ADR-092 6d: setMeta's refusal once the sale left the cart or money is live; custom fields change only in the cart. */
export const META_CHANGE_REFUSED = 'Custom fields can only change in the cart. Cancel the payment to change them, or start a new order.';
/** ADR-092 6d: setMeta's refusal of an empty, too long or `_` key, or of a new key past ORDER_META_MAX. */
export const META_INVALID = 'A custom field needs a name of at most 255 characters that does not start with "_", and a sale takes at most 50.';
/** ADR-099: addCustomLine's and updateLine's refusal of a virtual or downloadable fact the store does not list, or below order.create 14. */
export const CUSTOM_FACT_REFUSED = 'This store does not record a custom item as virtual or downloadable.';
/** ADR-092 6b: updateLine's refusal once the sale left the cart; a line's name, SKU and regular price change only in the cart. */
export const LINE_EDIT_REFUSED = 'A line can only be edited in the cart. Cancel the payment to edit it, or start a new order.';
/** setQuantity's refusal of a part or non-finite quantity (ADR-091; part quantities need the store's decimal setting, a later step). */
export const INVALID_QUANTITY = 'Enter a whole number for the quantity.';
/** No payment and no completion while a sale with a returned line totals below 0. */
export const SALE_BELOW_ZERO = 'This sale totals less than zero. Use Refund on the original order to give money back.';
/** Refusal of a returned line while a coupon is on the sale: the store cannot price both together. */
export const RETURN_WITH_COUPON = "Remove the coupon before you return an item. The store can't take both in one sale.";
/** Refusal of a coupon while a returned line is in the sale. */
export const COUPON_WITH_RETURN = "Remove the returned item before you add a coupon. The store can't take both in one sale.";
/** No payment and no completion while the sale holds a returned line the store no longer declares `returnLines` for. */
export const RETURN_LINES_UNAVAILABLE = "This store can't take a returned item in a sale. Remove it before you take payment.";
/** #1095: restore()'s refusal of a removal whose sale moved on (reset, parked, resumed, finished), whose customer changed or whose sale was re-taxed since, or that is already back. */
export const RESTORE_STALE = 'This item can no longer be put back. Add it again.';
/** Taken by `removal()` before a remove; pass it to `restore()`. Hosts never build one. */
export type SaleRemoval = { readonly kind: 'line' | 'fee' | 'shipping'; readonly id: string; readonly item: LineItem | ChargeLine;
  readonly index: number; readonly orderId: string; readonly taxContext: TaxContext; readonly epoch: number };
/** The sale's tax context and, with `taxContextFor`, the address it matched (#722). */
type SaleTax = { taxContext: TaxContext; location?: woocommerceTax.ResolvedTaxLocation; unknown?: true };

function taxInput(customer: CustomerSummary | null, addresses?: SaleAddresses): SaleTaxInput {
  if (!addresses) return customer;
  if (!customer) return addresses.billing || addresses.shipping ? addresses : null;
  const { billing: _billing, shipping: _shipping, ...rest } = customer;
  return { ...rest, ...addresses };
}
// The start of the message addOne sets when a terminal reference is dropped; a later tender change keeps it.
const REFERENCE_DROPPED = "The terminal's payment reference couldn't be kept";
const RESUME_SCREEN_CLOSED = 'The sale screen closed while the sale was being resumed; resume it again';
// A paid draft's code in `applied`, kept as parked with no `find` at resume: never passed to codes.apply; a re-price replaces it.
const KEPT = Symbol('kept coupon');
/**
 * How often a hung save re-asks `isStored`, while the order is built and its save is still in flight
 * and unconfirmed: an app whose tender has no New sale control while saving (the Front desk,
 * 2026-09-28) never re-asks otherwise, so the cashier could only wait for a hung post-insert step.
 * `useSale`'s `hungSaveCheckMs` overrides this; that option is tests only.
 */
export const HUNG_SAVE_CHECK_MS = 5000;
/**
 * An `onSaleCompleted` call unsettled after this long is treated as failed, so the sale offers Retry;
 * the register can be closed once the retry succeeds (Front desk, 2026-11-23).
 */
export const SAVE_TIMEOUT_MS = 60_000;
/** Resolves once all of these have ended, or after `ms`. */
async function ended(running: Promise<void>[], ms = SAVE_TIMEOUT_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([Promise.allSettled(running), new Promise<void>(resolve => { timer = setTimeout(resolve, ms); })]); }
  finally { clearTimeout(timer); }
}
// Retry a failed live write after one second, then five, then every thirty seconds.
const AUTOSAVE_RETRY_MS = [1000, 5000, 30_000];
/** What an open parked copy keeps of the parked sale it was. */
type ParkedMarks = { parkedBy?: string; unfinished?: UnfinishedRecord };
/** Where the copy of an open sale is stored: as the live draft of a session, or as an open parked copy. */
type CopyHome = { sessionId: string; registerId: string; open?: undefined } | { open: ParkedMarks; sessionId?: undefined };
// Reopened legs are already in the stored order; a draft under that id would block reopen.
const holdsOwnMoney = (sale: Order, entered?: EnteredPayment) => !!entered || sale.payments.some(leg => leg.reopened !== true);
/** Whether the till can restore every payment in this copy. */
const eligibleLegs = (data: string): boolean => (JSON.parse(data).payments ?? []).every((leg: Payment) =>
  leg.captureMode === undefined || leg.captureMode === 'manual' || (leg.captureMode === 'server' && !leg.partial));

/** Runs a builder call; an `Error` it throws becomes the refusal message to show, anything else is rethrown. */
function refusalOf<T>(run: () => T): T | string {
  try { return run(); } catch (error) { if (error instanceof Error) return error.message; throw error; }
}

type NoSessionAnswer = Awaited<ReturnType<NonNullable<EarlierCash['noSessionCash']>>> | 'unanswered';
/** Cash this sale holds that was taken while the till knew no session. */
function takenNoSession(leg: Payment): leg is Payment & { noSessionRegisterId: string } {
  return leg.method === 'cash' && countsTowardPaid(leg) && !leg.locked && !leg.reopened && !leg.sessionId && leg.noSessionRegisterId !== undefined;
}

/** Call under a `TaxProvider`: its tax context and the settings' currency price every sale. */
export function useSale(settings: Pick<StoreSettings, 'currency' | 'calcDiscountsSequentially' | 'preventOverselling'>, opts: {
  registerId: string; cashierRef: string;
  /** The store's cashier check id for the cashier on this register, sent at order.create 15; an empty string is no id. */
  cashierCheckId?: string; capabilities?: ServerCapabilities;
  /** The app offers returned items: a line may have a whole quantity of -1 or less, when the store's `returnLines` capability takes them too. Off by default. */
  returnLines?: boolean;
  /** The methods the till offers (uvp): the pay-back's refund rules and the cash rounding rule on a reopened unknown_variant sale. Absent is defaultPaymentMethods(). */
  paymentMethods?: readonly PaymentMethodDescriptor[];
  /** Restored card payments with no intent are looked up with the store through these drivers (#2466). Absent: today's Release. */
  restartLookup?: { drivers: PaymentDriverRegistry; methods: readonly PaymentMethodDescriptor[] };
  earlierCash?: EarlierCash;
  /** The platform's discount codes (ADR-077 amendment 3), e.g. woocommerceDiscountCodes.createDiscountCodes(source); without them, applyCoupon refuses with COUPONS_UNSUPPORTED. */
  discountCodes?: SaleDiscountCodes<any>;
  /**
   * Awaited after startTender's own checks, before the tender starts (ADR-089 D11): resolves to a refusal to show,
   * or null to start. Typically `(attempt) => host.dispatch('checkout.tender.start', attempt, sources)` from
   * `@tallyui/extensions`. Without it startTender starts at once, as before; a rejection refuses with TENDER_GATE_FAILED.
   */
  tenderGate?: (attempt: { method: 'cash' | 'external' }) => Promise<string | null>;
  /**
   * Put on every new sale, as v2's store setting `default_customer` (or the cashier, `default_customer_is_cashier`)
   * is on every new cart: the first sale and each one after complete, discard, park, newSale or a switch to New,
   * never a resumed one. The app resolves which customer. A cashier's change, Guest included, stays on that sale.
   * A change applies at once to an idle cart, else to the next new sale. One `setCustomer` would refuse is skipped
   * (the sale starts on guest, with no error).
   */
  defaultCustomer?: CustomerSummary | null;
  /** Where `park()` keeps parked carts; create it with `orderDraftSchema` */
  drafts?: RxCollection;
  /**
   * While a session is in force, save the live sale in `drafts` once it holds a payment, line, fee or shipping charge.
   * Without a payment this also needs `orders` for the check that restores the cart on start. An empty cart or one
   * with only a customer or note is never saved. The draft keeps the sale's id and is never listed as parked.
   * On by default. Pass `false` to turn it off. A failed write logs a `sale-autosave-failed` register fact once
   * per sale and never stops the sale. A failed write is tried again while the sale is open.
   * Without a session, a sale with a payment of its own, also a cancelled or failed one, is still saved to the live
   * copy it already has, under that copy's session and register. One that has no copy is saved as an open parked copy
   * when `orders` is passed (#2898). Nothing else is saved, and the live copy of a sale without one is removed.
   */
  autosave?: boolean;
  /** The till's pos_orders. Pass null while the collection is not ready. Undefined means the app does not supply orders.
   * Resumed and reopened sales are checked before completion: see SALE_FINISHED_ELSEWHERE.
   * #1895: discardAndPayBack() records the pay-back on the refused original here; without it, it refuses DISCARD_PAY_BACK_FAILED. */
  orders?: RxCollection<PosOrder> | null;
  /**
   * #1899: the till's catalogue lookup, as reopenRefusedOrder's `variantGone`. While the live sale is a reopened unknown_variant sale,
   * a marked line the lookup answers false for loses its mark; no line is ever marked by it. Answer false only if the loaded catalogue sells it;
   * answer true when unsure (e.g. missing while syncing), the opposite of reopenRefusedOrder. Only reuse a lookup that answers that way.
   * Pass undefined until loaded, then a new function when the catalogue changes: each (cart, lookup) pair is checked once, and again after a park and resume.
   * A clear that would leave no exit is skipped until a new lookup or cart (partial clear off discard, or old rounding without the capability). */
  variantGone?: (productId: string, variantId?: string) => boolean;
  /**
   * The current unit price (integer minor units) of a variant in the till's catalogue, or undefined when unknown.
   * When set, `resume()` re-prices the restored lines from it unless asked to keep the parked prices. A line whose price
   * was typed with `setUnitPrice` keeps that price (ADR-110).
   */
  currentPrice?: (variantId: string) => number | undefined;
  /**
   * The variant's current stock in the till's catalogue (`StockLevel`), or undefined when it is not on this device.
   * With the store's `preventOverselling`, `setQuantity` checks a raise against it, and `add` prefers it to the entry's own stock.
   * Undefined means different things in the two paths: `add` falls back to the entry's own stock, while a `setQuantity` raise refuses as not loaded.
   * Without it, `setQuantity` raises are not checked.
   * Lines whose `stockFor` stock carries the same `poolId` are counted together. When `stockFor` has no record of the
   * variant being added, `add` takes the pool from the entry's own stock; cart lines use `stockFor`, else the pool each carries from its add.
   */
  stockFor?: (variantId: string) => StockLevel | undefined;
  /**
   * When set, `complete()` stamps the finalized order with this session before `onSaleCompleted`.
   * `complete()` runs after the money is taken, so a refused stamp (the session closed or went
   * missing) never stops the sale: it goes on to `onSaleCompleted` and the receipt with
   * `lateSessionId` instead of `sessionId`, and a `late-sale` register fact is recorded (ADR-032).
   * The session stamped is the one in force when the tender started (`startTender`), pinned for that
   * tender: this option going undefined mid-tender (the session closed) doesn't skip the stamp. A
   * tender that pinned none, with a session here at `complete()`, stamps it and logs a warning.
   */
  session?: { id: string; sessions: RegisterSessionCollection };
  onSaleCompleted?: (posOrder: PosOrder) => Promise<void> | void;
  /**
   * Asked after `onSaleCompleted` throws, or on a `newSale()` refused mid-save: whether that order is confirmed stored
   * (medusapos: `useOrderOutbox`'s `isStored`). Only a true answer sets `canContinue`; without it, a failed save offers Retry only.
   */
  isStored?: (posOrder: PosOrder) => Promise<boolean>;
  /** Tests only: overrides HUNG_SAVE_CHECK_MS, so a test can shrink the hung-save poll's interval. */
  hungSaveCheckMs?: number;
  /** Tests only: overrides SAVE_TIMEOUT_MS, so a test can shrink the save's time bound.
   * A longer value does not lengthen the 60 seconds that closing the register waits for a sale whose screen was left. */
  saveTimeoutMs?: number;
  /**
   * #722: the tax context for a customer's address (`saleTaxContexts(settings)`, memoized). Each new sale is taxed for its
   * customer, and `setCustomer` re-taxes a cart whose new customer moves the matched rates; tender and receipt keep theirs.
   * Without it, every sale is taxed by `useTax()`.
   */
  taxContextFor?: (input: SaleTaxInput) => SaleTaxContext;
}) {
  const taxContext = useTax();
  const formatMoney = useFormatMoney();
  // The store's context and the settings the sale started with, for the idle reset; the sale's own context is `taxNow`.
  const madeWith = useRef({ taxContext, currency: settings.currency, taxContextFor: opts.taxContextFor });
  function contextFor(customer: SaleTaxInput): SaleTax {
    return opts.taxContextFor ? opts.taxContextFor(customer) : { taxContext };
  }
  // The live builder's tax context, the store's or its customer's, and the address it matched (#722), from one
  // `taxContextFor` call: a newer function mid-sale never changes the address the sale's lines were taxed on.
  const taxNow = useRef<SaleTax>({ taxContext });
  // Last own-input refusal from `setQuantity`/`addLine` (stock or quantity); the next successful `setQuantity` clears it and nothing else.
  const stockRefused = useRef<string | null>(null);
  // The latest capabilities, for a check that runs from an older render's closure (a tender gate's answer).
  const capabilitiesNow = useRef(opts.capabilities);
  capabilitiesNow.current = opts.capabilities;
  const returnLinesNow = useRef(opts.returnLines);
  returnLinesNow.current = opts.returnLines;
  /** The app offers returned lines and the store takes them, asked anew at each use: every builder of this sale gets the function. */
  const allowReturnLines = () => returnLinesNow.current === true && capabilitiesNow.current?.returnLines === true;
  /**
   * A picked or default customer with its `taxIdSource`, a caller's own replaced. For a store that copies the customer's ids
   * (`customerTaxIdsCopied`), its list is marked `'customer'`, cleaned, or left out when it does not clean: the store has it. A reopened store order gets no mark.
   */
  function ownTaxIds(customer: CustomerSummary, reopened = false): CustomerSummary {
    const { taxIdSource, ...unmarked } = customer, { taxIds, ...rest } = unmarked;
    if (reopened || capabilitiesNow.current?.customerTaxIdsCopied !== true || !taxIds?.length) return taxIdSource === undefined ? customer : unmarked;
    const cleaned = cleanTaxIds(taxIds);
    return { ...rest, ...(cleaned ? { taxIds: cleaned } : {}), taxIdSource: 'customer' };
  }
  // The default customer for a new sale, unless the server would refuse it: then the sale starts on guest.
  function defaulted(): CustomerSummary | null {
    const customer = opts.defaultCustomer ?? null;
    return customer && !customerRefusal(customer) ? ownTaxIds(customer) : null;
  }
  const defaultKey = opts.defaultCustomer ? JSON.stringify([opts.defaultCustomer.id, opts.defaultCustomer.name, opts.defaultCustomer.email]) : '';
  const defaultSeen = useRef(defaultKey);
  const resetRefused = useRef(false); // the idle reset was refused for a held taken payment; its error is set once, not on every render (row 516)
  const [rendered, setBuilder] = useState(() => {
    const customer = defaulted();
    taxNow.current = contextFor(customer);
    const first = createOrderBuilder({ currency: settings.currency, taxContext: taxNow.current.taxContext, allowReturnLines });
    if (customer) first.setCustomer(customer);
    return first;
  });
  // The live builder, which every mutator reads (#301): newSale() sets it before setBuilder(next) renders, so a
  // call from an older render never reaches a discarded builder. The state only moves the `order` subscription.
  const builderNow = useRef(rendered);
  const resets = useRef(0);
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => { unmounted.current = true; };
  }, []);
  const paidBackOn = useRef<OrderBuilder | null>(null);
  const goneChecked = useRef<{ builder: OrderBuilder; variantGone: (productId: string, variantId?: string) => boolean } | null>(null);
  const applied = useRef(new Map<string, unknown>());
  const appliedWith = useRef<SaleDiscountCodes<any> | null>(null);
  const categories = useRef(new Map<number, { id: number }[]>());
  function discountState(order: Order, accepted: ReadonlyMap<string, unknown>): SaleDiscountState<unknown> {
    return { order: order.exemptedFrom ?? order, accepted: new Map(accepted), categories: categories.current, settings: { calcDiscountsSequentially: settings.calcDiscountsSequentially } };
  }
  function codesFor(): SaleDiscountCodes<any> | null {
    return opts.capabilities?.coupons === true && (opts.capabilities?.orderCreate ?? 1) >= 6 && opts.discountCodes
      && opts.discountCodes.supports({ capabilities: opts.capabilities, rounding: taxContext.rounding }) ? opts.discountCodes : null;
  }
  const [order, setOrder] = useState(() => rendered.getSnapshot());
  const [stage, setStage] = useState<SaleStage>({ kind: 'cart' });
  const [restored, setRestored] = useState<{ at: string } | null>(null);
  const [demoted, setDemoted] = useState<readonly { id: string; reason: 'other-session' | 'other-register' | 'card-payment' | 'not-restored' }[]>([]);
  // #3614: what idle resets took off this sale. Apart from the error, so nothing the cashier does next clears it.
  const [discountsRemoved, setDiscountsRemoved] = useState<DiscountsRemoved | null>(null);
  const discountsRemovedNow = useRef<DiscountsRemoved | null>(null);
  function markDiscountsRemoved(notice: DiscountsRemoved | null) { discountsRemovedNow.current = notice; setDiscountsRemoved(notice); }
  const [storedError, setError] = useState<string | null>(null);
  // #3203: the last resume message that ends in `parkedTotalChanged`, what it says without it, and the total it names.
  const [toldTotal, setToldTotal] = useState<{ message: string; others: string | null; totalMinor: number } | null>(null);
  // #3222: the resumed sale's payments that hold its parked tax rates, with the last order they held; then, once the last of them ended, the message.
  // `told`: the total last told while the coupons wait for a price, without its cash roundings.
  const parkedHold = useRef<{ legIds: readonly string[]; last: Order; told?: number } | null>(null);
  const [holdEnded, setHoldEnded] = useState<{ message: string; totalMinor: number } | null>(null);
  const [warning, setWarning] = useState<SaleWarning | null>(null);
  const warningSeq = useRef(0);
  const [paidBack, setPaidBack] = useState<SalePaidBack | null>(null);
  const paidBackSeq = useRef(0);
  function warn(name: string) {
    setWarning({ kind: 'backorder', name, seq: ++warningSeq.current });
  }
  // App configuration is checked on every render (so on mount and on each change), by finalize's own rule, which
  // stays the backstop: while it's bad, `error` shows it and complete() refuses, before the first sale's money.
  const configError = referenceError('cashierRef', opts.cashierRef) ?? referenceError('cashierCheckId', opts.cashierCheckId) ?? referenceError('registerId', opts.registerId);
  /** A close of this register in the sale's own database, or in any while `orders` doesn't tell which that is (#3326). */
  const registerClosing = () => isRegisterClosing(opts.registerId, opts.orders?.database);
  // The pending completion: the order complete() built for this tender attempt. The ref is read
  // synchronously by complete() and the lock; `saving` mirrors it (true from complete()'s entry) for rendering.
  const pending = useRef<{ order: Order; posOrder: PosOrder; askOrders: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const successors = useSuccessors(opts.orders, canBeFinishedElsewhere(order) ? order.id : null);
  // While this till saves the sale, after a failed save and on the receipt, the stored order may be its own.
  const finishedElsewhere = !successors.length || saving || stage.kind === 'receipt' ? null : giveBackSentence(order, successors) ?? SALE_FINISHED_ELSEWHERE_OPEN;
  // #3659: once another order finished the sale it can't be reopened, so the coupon sentence gives way to the finished sale's own (none while saving).
  const currentError = storedError === COUPON_CARRY_STALE && successors.length !== 0 ? finishedElsewhere : storedError;
  // While `toldTotal`'s message is up, its two totals are left out as soon as the sale has another total than the one they name.
  const saleError = toldTotal && storedError === toldTotal.message && order.totalMinor !== toldTotal.totalMinor ? toldTotal.others : currentError;
  const toGiveBack = finishedElsewhere === null ? [] : paymentsToGiveBack(order.payments, successors.flatMap((row) => row.payments), paymentMadeFrom);
  const heldElsewhere: readonly string[] = finishedElsewhere === null ? [] : order.payments.filter((leg) => isLiveLeg(leg) && !leg.reopened && !toGiveBack.includes(leg)).map((leg) => leg.id);
  // While a completion is pending (a failed save), its own error comes first: Retry still delivers it.
  // Apart from `storedError`, so no later step of the void clears it. Not while saving: an error there means a failed save.
  const holdMessage = holdEnded && !saving && order.totalMinor === holdEnded.totalMinor ? holdEnded.message : null;
  const shownError = saleError && holdMessage ? `${saleError}${/[.!?]$/.test(saleError) ? '' : '.'} ${holdMessage}` : saleError ?? holdMessage;
  const error = saving && saleError ? saleError : configError ?? shownError;
  // The session pinned by startTender for this tender (`undefined` inside: none); null until a tender starts.
  const tenderSession = useRef<{ session: typeof opts.session } | null>(null);
  const tenderGatePending = useRef(false);
  // #3653: the payment screen was opened without asking the app's tenderGate, so it takes no new money until startTender has asked it.
  const gateOwed = useRef(false);
  // The ids, at the tender, of payments whose terminal references were dropped.
  const droppedReferences = useRef<Set<string>>(new Set());
  // The pending completion isStored confirmed stored after its save failed; `canContinue` mirrors it for
  // rendering. `attempts` counts complete() attempts, so a confirmation that lands after a new one is dropped.
  const confirmed = useRef<{ order: Order; posOrder: PosOrder } | null>(null);
  const [canContinue, setCanContinue] = useState(false);
  const attempts = useRef(0);
  // The hung-save poll (at most one at a time): deliver() arms it while a completion's save is in
  // flight, and it, confirm() and unmount all clear it.
  const hungSaveTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  // Guards overlapping isStored checks (#161 review), per completion: a tick skips only while its own
  // completion's check is already in flight, so an isStored slower than the interval never has more
  // than one check running at once for that completion. Scoped to the completion (not a bare boolean)
  // so a completion whose isStored never settles can never block a later sale's own poll (#161 follow-up).
  const checking = useRef<{ order: Order; posOrder: PosOrder } | null>(null);
  function clearHungSaveTimer() {
    if (hungSaveTimer.current !== null) { clearInterval(hungSaveTimer.current); hungSaveTimer.current = null; }
  }
  function confirm(completion: { order: Order; posOrder: PosOrder } | null) {
    confirmed.current = completion;
    if (completion) endCompletionHold(completion.order.id, inFlight);
    setCanContinue(!!completion);
    clearHungSaveTimer();
  }
  // The complete() call in flight, and the stage as of the last render or receipt, both read synchronously.
  const inFlight = useRef<Promise<void> | null>(null);
  const unknownVoids = useRef(new Map<string, string>());
  /** #3215: the reopened reader payments whose last cancel answered that the provider already took them. In memory only. */
  const takenHolds = useRef(new Set<string>());
  const restart = useRef(noRestartLegs);
  const tillAmountOf = useRef(new Map<string, number>());
  const notFound = useRef(new Set<string>());
  const [, bumpRestart] = useState(0);
  // park() and resume() calls in flight, which the register reads as `saving` (#1275).
  const moving = useRef(0);
  // park()'s guard for in-flight terminal collects on this sale (#2499).
  const collecting = useRef(0);
  const settling = useRef(new Map<string, number>());
  // `moving` mirrored for rendering (#2036).
  const [switching, setSwitching] = useState(false);
  function startMove() { if (moving.current++ === 0) setSwitching(true); }
  function endMove() { if (--moving.current === 0) setSwitching(false); }
  const stageNow = useRef(stage);
  stageNow.current = stage;
  // The latest sentence, for a collect that started before the other order arrived.
  const finishedElsewhereNow = useRef(finishedElsewhere);
  finishedElsewhereNow.current = finishedElsewhere;
  /** Shows SALE_SAVING during a draft move or from complete()'s entry through a pending retry. */
  function locked() {
    const active = busy() || moving.current > 0;
    if (active) setError(SALE_SAVING);
    return active;
  }
  // Decided at each resume and never stored: the sale stands at its parked figures, which are not today's, so nothing but its payments may change.
  const settleOnlyNow = useRef(false);
  const [settleOnly, setSettleOnly] = useState(false);
  function markSettleOnly(on: boolean) { settleOnlyNow.current = on; setSettleOnly(on); }
  const enteredNow = useRef<EnteredPayment>(undefined);
  const [entered, setEntered] = useState<EnteredPayment>();
  const prefillTime = useRef<{ id: string; at: string }>(undefined);
  function markEntered(note?: EnteredPayment) { enteredNow.current = note; setEntered(note); }
  function enteredAmount({ amountMinor: amount }: EnteredPayment) {
    const { currency } = builderNow.current.getSnapshot();
    return formatMoney({ amount, currency }) ?? `${amount} ${currency}`;
  }
  function enteredSentence() { return enteredNow.current ? enteredNotCompleted(enteredAmount(enteredNow.current)) : null; }
  function settleOnlyRefusal(sentence: string | null = null): string | null {
    const reason = settleOnlyNow.current ? sentence ?? settleOnlySentence(builderNow.current.getSnapshot()) : enteredSentence();
    if (!reason) return null;
    const refusal = busy() || moving.current > 0 ? SALE_SAVING : reason;
    setError(refusal);
    return refusal;
  }
  /** A completion is in flight or pending, independent of draft moves. */
  function busy() { return !!(inFlight.current || pending.current); }
  /** Line and total changes' guard: SALE_SAVING while saving or moving, SALE_FINISHED on the receipt, liveLegRefusal() while an unlocked leg is captured or in motion; sets it as the error. */
  function editRefusal(): string | null {
    const refusal = busy() || moving.current > 0 ? SALE_SAVING : stageNow.current.kind === 'receipt' ? SALE_FINISHED : settleOnlyNow.current ? settleOnlySentence(builderNow.current.getSnapshot()) : enteredSentence() ?? liveLegRefusal();
    if (refusal) setError(refusal);
    return refusal;
  }
  /** A custom line's `virtual` or `downloadable` needs order.create 14 and the store's `customLineFacts` listing it (ADR-099). */
  function factRefusal({ virtual, downloadable }: { virtual?: boolean; downloadable?: boolean }): string | null {
    const facts = opts.capabilities?.customLineFacts;
    return (virtual || downloadable) && ((opts.capabilities?.orderCreate ?? 1) < CUSTOM_LINE_FACTS_ORDER_CREATE_VERSION
      || (virtual && facts?.virtual !== true) || (downloadable && facts?.downloadable !== true)) ? CUSTOM_FACT_REFUSED : null;
  }
  // Prefix pool and variant ids so an unrelated variant whose id equals a pool id is never counted in that pool.
  function poolOf(variantId: string, carried?: string): string {
    const stock = opts.stockFor?.(variantId), poolId = stock === undefined ? carried : stock.poolId;
    return poolId === undefined ? `variant:${variantId}` : `pool:${poolId}`;
  }
  function unitsInPool(poolId: string, exceptLineId?: string, variantId?: string): number {
    return builderNow.current.getSnapshot().lineItems.reduce((units, line) =>
      !line.custom && line.id !== exceptLineId && line.variantId !== undefined
        && (line.variantId === variantId || poolOf(line.variantId, line.stockPoolId) === poolId) ? units + Math.max(0, line.quantity) : units, 0); // a returned line takes no stock
  }
  function lookupFor(leg: Payment) {
    const lookup = opts.restartLookup;
    const method = lookup?.methods.find(method => method.id === (leg.methodId ?? leg.method) && wireMethodOf(method) === leg.method && method.capture.mode === 'server');
    const driver = lookup && method && driverForMethod(lookup.drivers, method);
    return method && driver?.capabilities.lookup === true && typeof driver.settle === 'function' ? { driver, method } : undefined;
  }
  const canLookUp = !!opts.restartLookup && ((leg: Payment) => !!lookupFor(leg));
  function releaseKindOf(paymentId: string) {
    const { payments } = builderNow.current.getSnapshot(), leg = payments.find(payment => payment.id === paymentId);
    if (!leg) return;
    const legs = restartLegsOf(payments, restart.current, canLookUp);
    if (legs.unknown.includes(paymentId)) return isUuid(paymentId) && lookupFor(leg) && !notFound.current.has(paymentId) ? 'lookup_first' : 'no_charge_found';
    if (legs.recheck.includes(paymentId) && !leg.paymentIntentId) return lookupFor(leg) && !notFound.current.has(paymentId) ? 'lookup_first' : 'store_cannot_find';
    if (overCapturedLegOf(paymentId)) return 'server_amount_differs';
  }
  const returningCash = useRef<{ paymentId: string; answer: Promise<boolean> } | null>(null);
  // What the register last said of each payment taken with no session (#3517), and the question it answered. In memory only.
  const noSession = useRef<{ asked?: string; sessionId?: string; registerId?: string; answers: Map<string, NoSessionAnswer> }>({ answers: new Map() });
  /** That answer, only for the session and register it was asked under; undefined when the register has no say in this payment. */
  function noSessionAnswer(leg: Payment): NoSessionAnswer | undefined {
    const { session, registerId, earlierCash } = autosaveNow.current.opts, kept = noSession.current;
    if (!earlierCash?.noSessionCash || earlierCash.sessionsOff() || !takenNoSession(leg)) return;
    return kept.sessionId === session?.id && kept.registerId === registerId ? kept.answers.get(leg.id) ?? 'unanswered' : 'unanswered';
  }
  /** Also cash with no session, unless the register said it may be voided or refused here: with no answer it is asked again, never voided. */
  function earlierCashLeg(leg: Payment) {
    const now = autosaveNow.current.opts, answer = noSessionAnswer(leg);
    if (answer) return answer !== 'not_named' && answer !== 'other_register';
    return leg.method === 'cash' && countsTowardPaid(leg) && !leg.locked && !leg.reopened
      && typeof leg.sessionId === 'string' && leg.sessionId.length > 0 && leg.sessionId !== now.session?.id
      && !now.earlierCash?.sessionsOff() && (!!now.earlierCash || leg.sessionId !== tenderSession.current?.session?.id);
  }
  function voidRefusalOf(paymentId: string): VoidRefusal | undefined {
    if (moving.current > 0) return 'saving';
    if (stageNow.current.kind === 'receipt') return 'sale_finished';
    const snapshot = builderNow.current.getSnapshot(), payment = snapshot.payments.find((p) => p.id === paymentId);
    if (payment && countedLeg(payment)) return 'after_close';
    if (payment?.locked) return 'leg_locked';
    if (payment?.reopened && !isReopenedHold(payment)) return 'leg_locked';
    if (busy()) return 'saving';
    const release = releaseKindOf(paymentId);
    if (release === 'lookup_first') return 'restart_lookup_first';
    if (release === 'no_charge_found' || release === 'store_cannot_find') return 'restart_unchecked';
    if (payment && hasUnresolvedPartial(payment)) return 'partial_unresolved';
    if (!payment || (payment.method !== 'cash' && payment.method !== 'external') || (!isReopenedHold(payment) && !tillCanVoidLeg(payment) && !legacyServerLeg(payment))) return 'not_voidable';
    return cashVoidRefusal(snapshot, paymentId, builderNow.current.getCashRoundingParts()) ?? (earlierCashLeg(payment) ? 'earlier_session' : noSessionAnswer(payment) === 'other_register' ? 'other_register' : undefined);
  }
  function overCapturedLegOf(paymentId: string) {
    if (!opts.restartLookup) return false;
    const snapshot = builderNow.current.getSnapshot(), leg = snapshot.payments.find(payment => payment.id === paymentId);
    return stageNow.current.kind !== 'receipt' && leg?.captureMode === 'server' && legStatus(leg) === 'captured' && !!leg.paymentIntentId
      && !leg.locked && !leg.reopened && !leg.partial && isUuid(leg.id) && !restartLegsOf(snapshot.payments, restart.current, canLookUp).recheck.includes(paymentId)
      // Without the marks of a coupon_invalid or total_mismatch sale: its reopened payments must not pay back what this one took too much.
      && changeOverCash({ ...snapshot, payments: snapshot.payments.filter(countsTowardPaid)
        .map((payment) => snapshot.reopenedFor === 'unknown_variant' ? payment : { ...payment, reopened: undefined }) }) > 0;
  }
  function showVoidRefusal(refusal: VoidRefusal) {
    const message = { sale_finished: SALE_FINISHED, after_close: AFTER_CLOSE_PAYMENTS_CHANGED, saving: SALE_SAVING,
      restart_unchecked: RESTART_LEG_UNCHECKED, restart_lookup_first: RESTART_LOOKUP_FIRST, earlier_session: EARLIER_CASH_NEEDS_RECORD, other_register: EARLIER_CASH_OTHER_REGISTER,
      later_cash_rounding: VOID_LATER_CASH_FIRST, partial_unresolved: PARTIAL_UNRESOLVED, leg_locked: null, not_voidable: null }[refusal];
    if (message) setError(message);
  }
  /** An unlocked leg on the live sale is captured or in motion: its total must not move. */
  function liveLeg() {
    return builderNow.current.getSnapshot().payments.some(isLiveLeg);
  }
  /** The sentence for the live payments on the sale, null with none: it names Cancel payment only when one of them has it. */
  function liveLegRefusal(): string | null {
    const live = builderNow.current.getSnapshot().payments.filter(isLiveLeg);
    if (live.length === 0) return null;
    return live.every((leg) => leg.reopened && !isReopenedHold(leg)) ? REOPENED_SALE_HAS_PAYMENT : SALE_HAS_PAYMENT;
  }
  function keptCodes() { return [...applied.current.values()].includes(KEPT); } // apply, remove and re-tax wait for the re-price
  // TallyUI#710: the coupon re-price in flight (at most one), the count of coupon changes that discards its result,
  // and the order snapshot a transient refusal or a throw stopped it on, with that reason.
  const repricing = useRef<Promise<string | null> | null>(null);
  const [couponsRepricing, setCouponsRepricing] = useState(false);
  const generation = useRef(0);
  const autosaves = useRef<Promise<void>>(Promise.resolve());
  const liveDraftId = useRef<string>(undefined);
  /** The collection the copy `liveDraftId` names is in: the app can pass another one, or none, while the sale is open. */
  const liveDraftIn = useRef<RxCollection>(undefined);
  /** Where that copy is stored; it says nothing about any other sale. */
  const liveHome = useRef<CopyHome & { drafts: RxCollection }>(undefined);
  const waitingCart = useRef<object>(undefined);
  const failedIds = useRef(new Set<string>()); // sales whose failed autosave is recorded: one fact per sale
  const retry = useRef<{ id: string; step: number; timer?: ReturnType<typeof setTimeout> }>(undefined);
  function stopRetry() {
    clearTimeout(retry.current?.timer);
    retry.current = undefined;
  }
  function retryWrite(id: string) {
    if (unmounted.current || liveDraftId.current !== id || stageNow.current.kind === 'receipt') return;
    const plan = retry.current ??= { id, step: 0 };
    if (plan.timer !== undefined) return;
    plan.timer = setTimeout(() => {
      plan.timer = undefined;
      const { opts: now, legSessionId, queueLiveDraft } = autosaveNow.current;
      const sale = builderNow.current.getSnapshot();
      if (sale.id !== id || stageNow.current.kind === 'receipt' || !now.drafts || now.autosave === false) return stopRetry();
      if (!liveDraftFor(sale)) return legSessionId() ? stopRetry() : retryWrite(id);
      if (moving.current > 0) return retryWrite(id);
      void queueLiveDraft(now.drafts);
    }, AUTOSAVE_RETRY_MS[Math.min(plan.step++, AUTOSAVE_RETRY_MS.length - 1)]);
  }
  function queueAutosave(orderId: string, sessionId: string | undefined, job: () => Promise<void>) {
    autosaves.current = autosaves.current.then(job).catch((error: unknown) => {
      if (failedIds.current.has(orderId)) return;
      failedIds.current.add(orderId);
      try {
        recordRegisterFact({ kind: 'sale-autosave-failed', orderId, sessionId, registerId: opts.registerId, error: error instanceof Error ? error.message : String(error) });
      } catch { /* A failing sink must not stop later autosaves. */ }
    });
    return autosaves.current;
  }
  function clearLiveDraft() {
    stopRetry();
    waitingCart.current = undefined; // a later add needs its own write after the removal
    // A database closed and opened again has new collection objects, and the one kept here can no longer remove anything.
    const id = liveDraftId.current, kept = liveDraftIn.current, passed = autosaveNow.current.opts.drafts;
    const drafts = kept && passed && sameDrafts(kept, passed) ? passed : kept;
    liveDraftId.current = undefined;
    if (liveHome.current?.open) liveHome.current = undefined; // openStoreOrder() sets liveDraftId itself: that order is no parked copy
    if (id && drafts) void queueRemoval(drafts, id);
  }
  function queueRemoval(drafts: RxCollection, id: string) {
    const left = isLeft(drafts, id);
    return queueAutosave(id, legSessionId(), async () => {
      try {
        const doc = await drafts.findOne(id).exec();
        if (left && !isLeft(drafts, id)) return; // resumed since: the copy belongs to that till now
        if (doc && isCartCopy(doc.toJSON().data)) await doc.remove();
        unmarkLeft(drafts, id);
      } catch (error) {
        if (left) retryLeft();
        throw error;
      }
    });
  }
  // Apart from `retry`, which follows the open sale and stops when that sale ends: these sales have already ended.
  const leftRetry = useRef<{ step: number; timer?: ReturnType<typeof setTimeout> }>({ step: 0 });
  function retryLeft() {
    const plan = leftRetry.current;
    if (unmounted.current || plan.timer !== undefined) return;
    plan.timer = setTimeout(() => {
      plan.timer = undefined;
      const { opts: { drafts }, queueRemoval } = autosaveNow.current;
      // Every left sale, not only the last: several can fail in a row. One a till holds open is that till's to store.
      if (drafts) for (const id of leftSalesOf(drafts)) if (!mountedSales.has(id)) void queueRemoval(drafts, id);
      void autosaves.current.then(() => {
        if (drafts && leftSalesOf(drafts).length) retryLeft();
        else plan.step = 0;
      });
    }, AUTOSAVE_RETRY_MS[Math.min(plan.step++, AUTOSAVE_RETRY_MS.length - 1)]);
  }
  // #1095: a removal from an older epoch is stale; bumped by every resetSale (new sale, park, resume, switch, receipt exit)
  // and every accepted customer change (setCustomer, setAddresses, setTaxIds).
  const removalEpoch = useRef(0);
  const stopped = useRef<{ order: Order; reason: string } | null>(null);
  const keptCoupons = useRef<Order['coupons']>(undefined); // the draft's coupons while KEPT placeholders hold; park writes them stale
  const keptLegIds = useRef<readonly string[]>([]); // the kept draft's parked live legs, held while KEPT placeholders hold
  const resumedLegIds = useRef<readonly string[]>([]); // a resumed draft's parked live legs, held until the sale resets (ADR-072 d3, amended 2026-11-22; row 328 F3)
  // a resumed draft's captured legs with no takenAt (parked before 4.2): taken, with no stamp invented (row 517)
  const resumedTakenIds = useRef<readonly string[]>([]);
  // An after-close sale's closure counted these legs, and finalize refuses any change to them: they are held like a locked leg.
  function countedLeg(p: { id: string }) { return !!builderNow.current.getSnapshot().afterClose?.payments.some((leg) => leg.id === p.id); }
  // BUG 2: a leg in motion is held too, so Back and a repeat startTender never drop a card the terminal may still capture.
  function heldLeg(p: Order['payments'][number]) { return !!p.locked || !!p.reopened || countedLeg(p) || (keptCodes() && isLiveLeg(p) && keptLegIds.current.includes(p.id))
    || (isLiveLeg(p) && resumedLegIds.current.includes(p.id)) || taken(p) || isInMotion(p) || !!p.partial || !!p.release; }
  function preFilled(p: Payment) { return legStatus(p) === 'captured' && !heldLeg(p); }
  /** #3563: a payment the restored notice may speak of: not cancelled, not failed, and not an amount the till only filled in. */
  function stands(p: Payment) { return legStatus(p) !== 'voided' && legStatus(p) !== 'failed' && !preFilled(p); }
  function paymentAtComplete() {
    const builder = builderNow.current, order = builder.getSnapshot();
    const fills = order.payments.filter(preFilled);
    if (fills.length !== 1 || order.payments.some(isInMotion)) return;
    const { id, method, amountMinor } = fills[0];
    const due = order.totalMinor - (order.paidMinor - amountMinor);
    if (due <= 0 || !(method === 'external' && amountMinor === due || method === 'cash' && amountMinor >= due)) return;
    const takenAt = new Date().toISOString(), where = takenWhere({}, legSessionId(), opts.registerId);
    return () => {
      if (carryRefusal()) return; // complete() refuses this sale, so the till does not record the filled-in amount
      if (builderNow.current !== builder || !builder.getSnapshot().payments.some(p => p.id === id && preFilled(p))) return;
      builder.takePayment(id, { takenAt, amountMinor: due, ...where,
        ...(method === 'cash' ? { tenderedMinor: amountMinor, changeMinor: amountMinor - due } : {}) });
    };
  }
  function draftSnapshot(builder: OrderBuilder) {
    const order = builder.getSnapshot(), payment = order.payments.find(preFilled);
    if (!payment) return { order, parts: builder.getCashRoundingParts(), enteredPayment: enteredNow.current, discountsRemoved: discountsRemovedNow.current };
    const { id, method, methodId, amountMinor, reference } = payment;
    if (prefillTime.current?.id !== id) prefillTime.current = { id, at: new Date().toISOString() };
    const enteredPayment: EnteredPayment | undefined = amountMinor > 0
      ? { paymentId: id, registerId: opts.registerId, method: method as EnteredPayment['method'], methodId, amountMinor, reference, at: prefillTime.current.at } : undefined;
    return { ...builder.snapshotWithout([id]), enteredPayment, discountsRemoved: discountsRemovedNow.current };
  }
  function taken(p: Order['payments'][number]) { return takenLeg(p) || resumedTakenIds.current.includes(p.id); }
  /** The live sale holds a captured taken payment (row 517's `taken`): newSale, openStoreOrder, resume and the empty-sale resets refuse it with SALE_PARTLY_PAID (row 516). */
  function holdsTakenPayment() { return builderNow.current.getSnapshot().payments.some((p) => !p.locked && legStatus(p) === 'captured' && taken(p)); }
  /** Prices the accepted codes again, as resume() checks them, on the live builder; resolves to the error it set, or null. */
  function reprice(): Promise<string | null> {
    if (repricing.current) return repricing.current;
    const b = builderNow.current, codes = appliedWith.current!, at = generation.current;
    let asked = b.getSnapshot();
    // A transient refusal or a throw stops the re-price, changing nothing; the effect skips the snapshot it stopped on.
    const stop = (reason: string) => {
      stopped.current = { order: asked, reason };
      if (builderNow.current === b && generation.current === at) setError(reason);
      return reason;
    };
    const run = (async () => {
      try {
        const kept = new Map<string, unknown>(), messages: string[] = [];
        for (const code of [...applied.current.keys()]) {
          asked = b.getSnapshot();
          const result = await codes.find(code, discountState(asked, kept));
          if ('refusal' in result && result.transient) return stop(result.refusal);
          const checked = 'refusal' in result ? result.refusal : codes.check(code, result.found, discountState(b.getSnapshot(), kept));
          const reason = checked === null ? null : asCouponRefusal(checked).refusal;
          if (reason === null) kept.set(code, (result as { found: unknown }).found);
          else messages.push(`Coupon ${code} was removed: ${reason}.`);
        }
        if (builderNow.current !== b || generation.current !== at) return null;
        asked = b.getSnapshot();
        codes.apply(b, discountState(asked, kept));
        applied.current = kept;
        keptCoupons.current = undefined; keptLegIds.current = [];
        if (!kept.size) appliedWith.current = null;
        const message = messages.length ? messages.join(' ') : null;
        // A refusal only a re-price could have set goes once the codes are priced.
        setError((current) => message ?? (current === COUPONS_REPRICING || current === stopped.current?.reason ? null : current));
        return message;
      } catch (error) { return stop(error instanceof Error ? error.message : String(error)); }
    })().finally(() => { repricing.current = null; setCouponsRepricing(false); });
    repricing.current = run;
    setCouponsRepricing(true);
    return run;
  }
  /** startTender's and complete()'s check: the live order's coupon prices are stale or being priced again. */
  function couponsUnpriced() { return !!(builderNow.current.getSnapshot().couponPricesStale || repricing.current); }
  function carriedCoupon() { return builderNow.current.getSnapshot().coupons?.some((coupon) => coupon.carried); }
  function holdsParked(sale: Order) { return sale.payments.some((p) => !!parkedHold.current?.legIds.includes(p.id) && (countsTowardPaid(p) || isInMotion(p))); }
  /** The sale's coupons still wait for a price, so its total may move again. */
  function couponsUnsettled(sale: Order) { return !!sale.couponPricesStale && applied.current.size > 0; }
  /** An added item or a started payment takes the hold's message away. The hold goes too, but a payment leaves it while the coupons are unsettled: their price is still to be told. */
  function clearHoldEnded(by: 'item' | 'payment') {
    setHoldEnded(null);
    const sale = builderNow.current.getSnapshot();
    if (!holdsParked(sale) && (by === 'item' || !couponsUnsettled(sale))) parkedHold.current = null;
  }
  function totalChanged(before: Order, now: Order) {
    const [from, to] = [before, now].map(({ totalMinor: amount }) => formatMoney({ amount, currency: now.currency }) ?? `${amount} ${now.currency}`);
    return parkedTotalChanged(from, to);
  }
  /** Shows newSale()'s refusal and returns it, so the caller can tell a refused call from a sale that was left. */
  function showRefusal(sentence: string | null) {
    setError(sentence);
    return sentence;
  }
  /** What an idle reset carries from the empty sale to the new one. */
  type KeptSale = Pick<Order, 'addresses' | 'addressSource' | 'taxExempt' | 'taxExemptReason' | 'currency' | 'discounts' | 'note' | 'meta' | 'storeOrder' | 'coupons'>;
  // newSale()'s body (see its doc comment for the guards): `newSale()` is `resetSale()` after newSale's guard, on the default customer.
  function resetSale(customer: CustomerSummary | null = defaulted(), restored?: OrderBuilder, restoredTax?: SaleTax,
    kept?: KeptSale): string | null {
    if (inFlight.current && !pending.current) return showRefusal(SALE_SAVING);
    if (pending.current && confirmed.current !== pending.current) {
      if (inFlight.current) checkStored(pending.current);
      return showRefusal(SALE_SAVING);
    }
    setRestored(null);
    markEntered(); prefillTime.current = undefined;
    // Before the removal, which can fail: only a sale that was left is marked, never an open one whose cart was emptied.
    if (liveDraftId.current && liveDraftIn.current) markLeft(liveDraftIn.current, liveDraftId.current);
    clearLiveDraft();
    confirm(null); pending.current = null;
    inFlight.current = null;
    tenderSession.current = null;
    droppedReferences.current.clear();
    unknownVoids.current.clear();
    takenHolds.current.clear();
    restart.current = noRestartLegs;
    tillAmountOf.current.clear();
    notFound.current.clear();
    setSaving(false);
    madeWith.current = { taxContext, currency: settings.currency, taxContextFor: opts.taxContextFor };
    const tax = restoredTax ?? contextFor(taxInput(customer, kept?.addresses));
    let next = restored ?? createOrderBuilder({ currency: settings.currency, taxContext: tax.taxContext, allowReturnLines });
    if (customer !== null) next.setCustomer(customer);
    if (!restored && kept?.addresses) next.setAddresses(kept.addresses, kept.addressSource ?? 'entered');
    let exemptTold: string | null = null;
    // #3611: the mark and its reason stay as far as the new settings allow them, and the cashier is told what went.
    if (!restored && kept?.taxExempt) {
      if (mayStayExempt(tax)) {
        next.setTaxExempt(true);
        if (kept.taxExemptReason && reasonMode !== undefined) next.setTaxExemptReason(kept.taxExemptReason);
        else if (kept.taxExemptReason) exemptTold = TAX_EXEMPT_REASON_REMOVED;
      } else exemptTold = TAX_EXEMPT_REMOVED;
    }
    // #3614: the note and the custom fields stay, and the discounts and coupons as far as the new settings allow them. What went is told.
    const codes = appliedWith.current;
    let accepted = new Map<string, unknown>(), discountGone = false;
    // The sale made after a store order is another sale: nothing of that order goes on it.
    if (!restored && kept?.storeOrder) discountGone = kept.discounts.some(({ couponCode }) => couponCode === undefined);
    else if (!restored && kept) {
      if (kept.note) next.setNote(kept.note);
      if (kept.meta) next.setMeta(kept.meta);
      const sameCurrency = kept.currency === next.getSnapshot().currency; // a fixed amount and a coupon are in the old one
      for (const { amountMinor: _amount, couponCode, ...discount } of kept.discounts) {
        if (couponCode !== undefined) continue; // its coupon puts it back
        if ((opts.capabilities?.orderCreate ?? 1) < 2 || (discount.type === 'fixed' && !sameCurrency)) discountGone = true;
        else next.applyOrderDiscount(discount);
      }
      if (applied.current.size && codes && sameCurrency && codesFor() && (!next.getSnapshot().taxExempt || opts.capabilities?.taxExemptCoupons === true)) {
        accepted = new Map([...applied.current].filter(([, found]) => found !== KEPT));
      }
      if (accepted.size) {
        const bare = next.getSnapshot();
        // Not checked again, as retax() does: an empty cart would fail a minimum spend the coupon passed.
        try { codes!.apply(next, discountState(bare, accepted)); }
        catch { // it may have put a part of a coupon on: back to the sale without any
          next = restoreOrderDraft(bare, { currency: settings.currency, taxContext: tax.taxContext, allowReturnLines });
          accepted = new Map();
        }
      }
    }
    // A carried coupon is on the order only, a kept one that waits for its price in `applied` only.
    const codeKey = (code: string) => code.trim().toLowerCase();
    const gone = new Map([...applied.current.keys(), ...(kept?.coupons ?? []).map(({ code }) => code)].map((code) => [codeKey(code), code]));
    for (const code of accepted.keys()) gone.delete(codeKey(code));
    const removed = { discount: discountGone, coupons: [...gone.values()] };
    if (restored) for (const leg of restored.getSnapshot().payments) {
      if (leg.status === 'pending' && lateTaken.has(lateTakenKey(restored.getSnapshot().id, leg.id))) restored.noteProviderTaken(leg.id);
    }
    builderNow.current = next;
    resets.current++;
    taxNow.current = tax;
    applied.current = accepted;
    keptCoupons.current = undefined; keptLegIds.current = []; resumedLegIds.current = []; resumedTakenIds.current = [];
    parkedHold.current = null; setHoldEnded(null); markSettleOnly(false);
    appliedWith.current = accepted.size ? codes : null;
    generation.current++;
    removalEpoch.current++;
    setBuilder(next);
    setOrder(next.getSnapshot());
    // Live at once, so a resume() in the same tick (switchSale) sees the cart before the next render.
    stageNow.current = { kind: 'cart' };
    setStage(stageNow.current);
    // #3611: a second settings change leaves the message of the first, which nobody may have read yet.
    setError((told) => exemptTold ?? (kept && (told === TAX_EXEMPT_REMOVED || told === TAX_EXEMPT_REASON_REMOVED) ? told : null));
    const told = discountsRemovedNow.current;
    markDiscountsRemoved(!kept ? null : !removed.discount && !removed.coupons.length ? told
      : { discount: removed.discount || !!told?.discount, coupons: [...new Set([...told?.coupons ?? [], ...removed.coupons])] });
    return null;
  }
  useEffect(() => {
    const subscription = rendered.order$.subscribe(setOrder);
    return () => subscription.unsubscribe();
  }, [rendered]);
  // TallyUI#710: a rendered order whose store-priced coupons went stale prices them again, one re-price at a time. Checked
  // on every render, so it runs again when one ends (the sale may have changed meanwhile), never on a snapshot one stopped on.
  // #1059 review: never while a leg is live, as a re-price moves the total. The coupons then stay stale, so startTender and
  // complete() keep refusing with COUPONS_REPRICING (couponsUnpriced) and finalize's stale check stays the backstop, until
  // the leg is voided, removed or fails; that changes the order, and this effect prices them again.
  useEffect(() => {
    if (order.couponPricesStale && applied.current.size > 0 && !repricing.current
      && stageNow.current.kind !== 'receipt' && !busy() && moving.current === 0 && !liveLeg() && stopped.current?.order !== order) void (appliedWith.current ? reprice() : dropKept());
  });
  // #3652: a change on the payment screen that makes the carried coupon stale is told at once, before a card is charged for a payment the sale then refuses.
  // If the change is undone or another order finished the sale, only that sentence goes. A returned line's sentence stays.
  const takingPayment = stage.kind === 'tender' && !settleOnly;
  const carryStale = !successors.length && !!order.couponPricesStale && !!order.coupons?.some((coupon) => coupon.carried);
  const carryStaleTold = useRef(false); // with nothing to take back, a payment screen that opens sets no state
  useEffect(() => {
    if (!takingPayment || (!carryStale && !carryStaleTold.current)) return;
    carryStaleTold.current = carryStale;
    setError((current) => !carryStale ? (current === COUPON_CARRY_STALE ? null : current)
      : current === RETURN_WITH_COUPON || current === RETURN_LINES_UNAVAILABLE || current === SALE_BELOW_ZERO ? current : COUPON_CARRY_STALE);
  }, [takingPayment, carryStale]);
  // #3222: however the last payment that holds the parked rates ends, the order shows it, and its total may be another.
  function tellHoldEnded() {
    const hold = parkedHold.current;
    if (!hold || hold.last.id !== order.id) return;
    if (holdsParked(order)) { hold.last = order; return; }
    // Unsettled coupons: wait for a re-price that runs or will start by itself. When a live leg or a stop is in its way, tell
    // the total of now and keep the hold, so the total they settle at is told against the same `last`.
    if (!couponsUnsettled(order)) parkedHold.current = null;
    else if (repricing.current || (!liveLeg() && stopped.current?.order !== order)) return;
    const goods = (sale: Order) => sale.totalMinor - remainderEntriesMinor(sale);
    const told = goods(hold.last) === goods(order) || hold.last.totalMinor === order.totalMinor ? undefined : goods(order);
    if (told === hold.told) return;
    hold.told = told;
    setHoldEnded(told === undefined ? null : { message: totalChanged(hold.last, order), totalMinor: order.totalMinor });
  }
  // On every render, as the re-price above: a re-price that stops changes no order. Each total is told once: the hold is dropped or remembers it.
  useEffect(() => { tellHoldEnded(); });
  useEffect(() => {
    const variantGone = opts.variantGone;
    if (!variantGone || settleOnlyNow.current || stageNow.current.kind === 'receipt' || busy() || moving.current > 0) return;
    const builder = builderNow.current;
    if (paidBackOn.current === builder) return;
    if (goneChecked.current?.builder === builder && goneChecked.current.variantGone === variantGone) return;
    goneChecked.current = { builder, variantGone };
    const ids = goneMarksToClear(builder.getSnapshot(), variantGone);
    if (!ids.length || goneClearHeld(builder.getSnapshot(), ids, opts.capabilities?.cashRounding === true)) return;
    builder.clearUnavailable(ids);
    if (!builder.getSnapshot().lineItems.some((line) => line.unavailable === true)) {
      dropGoneLineError();
    }
  });
  // Runs at most once per (builder, lookup); the updater returns the current value when nothing changes, so there's no update chain.
  function dropGoneLineError() {
    setError((current) => current === REOPEN_LINE_UNAVAILABLE || current === REOPEN_LINE_UNAVAILABLE_DISCARD || current === REOPEN_LINE_UNAVAILABLE_CANCEL ? null : current);
  }
  function dropKept() { // kept coupons resumed with no discount codes: nothing can price them again
    builderNow.current.setCoupons([], { kind: 'store-priced', priced: new Map(), basis: '' });
    applied.current.clear();
    keptCoupons.current = undefined; keptLegIds.current = [];
    setError(COUPONS_UNSUPPORTED);
  }
  // New tax settings or currency wait until the sale is idle (an empty cart), then start a new sale keeping its customer, addresses, exempt mark, note, custom fields, discounts and coupons:
  // a sale in progress (lines, tender or receipt) finishes on the settings it started with (a money rule), and an empty
  // sale holding a taken payment waits too, refused with SALE_PARTLY_PAID (row 516).
  const idle = stage.kind === 'cart' && !order.lineItems.length && !order.fees?.length && !order.shipping?.length;
  // A layout effect, on live idleness (#301): it runs inside the settings' commit, before any tap can be handled, and
  // the rendered `idle` would miss a line added since this render (it would then be dropped with the old builder).
  // A new default customer starts a new sale on it at once when idle, as v2 seeds its new cart again; never held pending.
  // The idle reset waits while a draft moves and runs again on the render that ends the move (#2509).
  function refuseIdleReset() { if (!resetRefused.current) setError(SALE_PARTLY_PAID); resetRefused.current = true; }
  useLayoutEffect(() => {
    if (moving.current > 0) return; // #2509: a change waits for the move; endMove's re-render runs this again
    const live = builderNow.current.getSnapshot();
    const liveIdle = stageNow.current.kind === 'cart' && !live.lineItems.length && !live.fees?.length && !live.shipping?.length && !inFlight.current && !pending.current;
    const newDefault = defaultSeen.current !== defaultKey;
    defaultSeen.current = defaultKey;
    const due = liveIdle && (newDefault || madeWith.current.taxContext !== taxContext || madeWith.current.currency !== settings.currency
      || madeWith.current.taxContextFor !== opts.taxContextFor);
    if (due && holdsTakenPayment()) refuseIdleReset();
    else { resetRefused.current = false;
      if (due) resetSale(newDefault ? undefined : live.customer ?? null, undefined, undefined, newDefault ? undefined : live);
    }
  });
  /**
   * #722: the cart rebuilt on `next`, its customer's context, as resume() restores a draft: the order id, lines, discounts,
   * fees, shipping and note are kept, line taxes re-derived from the new rates, and the applied codes put back (store-priced
   * ones go stale and price again, as the basis has the customer). `applied`, the error and the stage are kept.
   */
  function retax(customer: CustomerSummary | null, next: SaleTax, addresses?: SaleAddresses, addressSource?: SaleAddressSource) {
    const snapshot = patchSale(builderNow.current.getSnapshot(), { customer, addresses, addressSource, ...(carriedCoupon() ? { couponPricesStale: true } : {}) });
    // A returned line held since the store took it stays through the rebuild; returnRefusal() stops the money.
    let rebuilding = true;
    const rebuilt = restoreOrderDraft(snapshot, { currency: snapshot.currency, taxContext: next.taxContext, allowReturnLines: () => rebuilding || allowReturnLines() });
    rebuilding = false;
    if (appliedWith.current && applied.current.size) appliedWith.current.apply(rebuilt, discountState(rebuilt.getSnapshot(), applied.current));
    builderNow.current = rebuilt;
    taxNow.current = next;
    setBuilder(rebuilt);
    setOrder(rebuilt.getSnapshot());
  }
  /**
   * #722, v2's rule: a cart is re-taxed for `customer` when that customer moves its rates and no money is live (tender,
   * receipt, a paid or moving leg finish on their rates). setCustomer's and cancelTender's check; true when it re-taxed.
   */
  function retaxFor(customer: CustomerSummary | null, addresses?: SaleAddresses, addressSource?: SaleAddressSource): boolean {
    if (settleOnlyNow.current) return false;
    const next = opts.taxContextFor?.(taxInput(customer, addresses));
    const { payments } = builderNow.current.getSnapshot();
    if (!next || next.taxContext === taxNow.current.taxContext || stageNow.current.kind !== 'cart' || busy()
      || capturedMinor(payments) !== 0 || payments.some(isInMotion) || keptCodes()) return false;
    retax(customer, next, addresses, addressSource);
    return true;
  }
  const liveCustomer = order.customer, taxContextFor = opts.taxContextFor;
  const liveAddresses = order.addresses, addresses = saleAddresses(order);
  const taxLocation = useMemo<SaleTaxLocation | undefined>(() => taxContextFor
    ? { ...taxContextFor(taxInput(liveCustomer, liveAddresses)).location, hasCustomer: liveCustomer !== null } : undefined, [liveCustomer, liveAddresses, taxContextFor]);
  // A screen that unmounts (medusapos: Sign out) mid-save must still leave a trace of the loss.
  useEffect(() => () => {
    clearHungSaveTimer();
    if (pending.current || inFlight.current) {
      saleLogger.error('useSale unmounted with a save pending or in flight',
        { orderId: pending.current?.posOrder.id, stage: stageNow.current.kind });
    }
  }, []);

  function addOne({ captureMode: rawMode, ...fields }: { id?: string; method: 'cash' | 'external'; methodId?: string; captureMode?: string; amountMinor: number; tenderedMinor?: number; changeMinor?: number; reference?: string; units?: Readonly<Record<string, number>>; status?: 'pending' | 'authorized' | 'captured' }, stamp: boolean, rounding?: Parameters<OrderBuilder['addPayment']>[1]): string {
    const captureMode = legCaptureMode(rawMode);
    const tender = { ...fields, ...(captureMode !== undefined ? { captureMode } : {}) };
    // A terminal reference finalize would refuse is dropped as it's entered, never the payment (the money is
    // taken): the tender applies without it, with a message that doesn't block complete() and a
    // localWarnings entry on the stored order naming the payment whose reference was dropped.
    const reason = referenceReason(tender.reference);
    const dropped = reason && (reason === 'nul' ? 'it contains a NUL character' : `it is over ${PAYLOAD_STRING_MAX} characters`);
    // addTender stamps a leg that enters captured; setTender's pre-filled leg waits for complete(), a pending one for capture.
    // Stamped here, never in addPayment, which the restore paths call too.
    // S3: a leg entering captured is also stamped with its tender's session; a pending or authorized one gets its session
    // at capture (setTenderStatus), which may be in a later session. No session: the register's mark (`takenWhere`).
    const captured = stamp && legStatus({ status: tender.status }) === 'captured';
    const takenAt = captured ? { takenAt: new Date().toISOString(), ...takenWhere({}, legSessionId(), opts.registerId) } : {};
    const kept = dropped ? { method: tender.method, amountMinor: tender.amountMinor, ...takenAt,
      ...(tender.id !== undefined ? { id: tender.id } : {}),
      ...(tender.captureMode !== undefined ? { captureMode: tender.captureMode } : {}),
      ...(tender.tenderedMinor !== undefined ? { tenderedMinor: tender.tenderedMinor } : {}),
      ...(tender.changeMinor !== undefined ? { changeMinor: tender.changeMinor } : {}),
      ...(tender.units !== undefined ? { units: tender.units } : {}),
      ...(tender.methodId !== undefined ? { methodId: tender.methodId } : {}), ...(tender.status !== undefined ? { status: tender.status } : {}) } : { ...tender, ...takenAt };
    const builder = builderNow.current;
    const { units, ...payment } = kept;
    clearHoldEnded('payment');
    const paymentId = builder.addPayment({ ...payment, id: payment.id ?? uuidv7(), ...(units && Object.keys(units).length ? { units } : {}) }, rounding);
    if (dropped) {
      droppedReferences.current.add(paymentId);
      setError(`${REFERENCE_DROPPED} (${dropped}); the payment is recorded without it.`);
    }
    try {
      if (dropped) saleLogger.warn("the terminal's payment reference was dropped", { reason: dropped, method: tender.method });
    } catch { /* a failing sink must never lose the tender */ }
    return paymentId;
  }

  const reasonMode = opts.capabilities?.taxExempt === true ? opts.capabilities.taxExemptReason : undefined;
  const reasonBlocked = reasonMode === 'required' && (opts.capabilities?.orderCreate ?? 0) < TAX_EXEMPT_REASON_ORDER_CREATE_VERSION;
  /** Whether an exempt sale made again on `tax` may keep its mark (an idle reset, a resume). */
  function mayStayExempt(tax: SaleTax) { return opts.capabilities?.taxExempt === true && !reasonBlocked && !tax.taxContext.pricesIncludeTax; }

  /** #1064: a customer's tax ids cleanTaxIds would refuse (a defaultCustomer, a restored draft) start no tender. */
  function taxIdsRefusal(): string | null {
    const taxIds = builderNow.current.getSnapshot().customer?.taxIds;
    return taxIds && cleanTaxIds(taxIds) === null ? TAX_IDS_INVALID : null;
  }

  function taxExemptReasonRefusal(): string | null {
    const snapshot = builderNow.current.getSnapshot();
    if (!snapshot.taxExempt || reasonMode !== 'required') return null;
    if (!snapshot.taxExemptReason) return TAX_EXEMPT_REASON_REQUIRED;
    if (reasonBlocked || snapshot.coupons?.some(coupon => !coupon.carried && coupon.lines === undefined)) return TAX_EXEMPT_REASON_NOT_SENDABLE;
    return null;
  }

  /** vendurepos#568: an exempt sale whose store no longer offers exemption takes no payment; finalize would refuse it after the money is taken. Turning exemption off stays allowed. */
  function taxExemptUnavailableRefusal(): string | null {
    return builderNow.current.getSnapshot().taxExempt && capabilitiesNow.current?.taxExempt !== true ? TAX_EXEMPT_UNAVAILABLE : null;
  }

  /** No payment starts, is added or completes the sale: a returned line the store no longer takes or beside a coupon (only a stored draft holds both), or a total below 0. */
  function returnRefusal(): string | null {
    const { lineItems, totalMinor } = builderNow.current.getSnapshot();
    if (!allowReturnLines() && lineItems.some((line) => line.quantity < 0)) return RETURN_LINES_UNAVAILABLE;
    if (holdsReturn() && couponOnSale()) return RETURN_WITH_COUPON;
    return totalMinor < 0 ? SALE_BELOW_ZERO : null;
  }
  /** #3652: no payment starts or is added while the sale's carried coupon is stale: its amount was for the sale as it was. */
  function carryRefusal(): string | null { return couponsUnpriced() && carriedCoupon() ? COUPON_CARRY_STALE : null; }
  // When the cashier tries to pay, reopening a finished sale without the coupon risks charging twice.
  function carryRefusalMessage(): string | null { return carryRefusal() === null ? null : finishedElsewhereNow.current ?? COUPON_CARRY_STALE; }
  /** #3648, #3654: either of those two refusals beside a payment in motion. The payment screen still opens, adding none, for only there can that payment be checked or cancelled. */
  function newMoneyStoppedInMotion() { return (returnRefusal() ?? carryRefusal()) !== null && paymentInMotion(builderNow.current.getSnapshot()); }
  /** Only on the payment screen: a payment added from the cart is not judged by the gate. */
  function gateRefusal(): string | null { return gateOwed.current && stageNow.current.kind === 'tender' ? TENDER_GATE_NOT_ASKED : null; }
  /** A returned line is refused while a coupon is applied, carried or being priced again. */
  function couponOnSale(): boolean {
    return applied.current.size > 0 || !!repricing.current || holdsCoupon(builderNow.current.getSnapshot());
  }
  function holdsReturn(): boolean { return builderNow.current.getSnapshot().lineItems.some((line) => line.quantity < 0); }

  function zoneRefusal(stage: { kind: string } = stageNow.current, legs?: Order['payments']) {
    const snapshot = builderNow.current.getSnapshot(), { customer, payments } = snapshot, addresses = saleAddresses(snapshot);
    return addressTenderRefusal({ stage, payments: legs ?? payments, addresses, addressSource: snapshot.addressSource ?? (addresses.billing || addresses.shipping ? 'customer' : undefined) },
      taxNow.current, opts.taxContextFor?.(taxInput(customer, customer ? {} : undefined)), capabilitiesNow.current?.orderCreate);
  }

  /** #1911: with no held money captured (Back and removeTender drop setTender's pre-filled leg), Clear can be made to work, so the sale is judged as Back leaves it: in the cart with its held legs (RULED 3). */
  function tenderZoneRefusal() {
    const held = builderNow.current.getSnapshot().payments.filter(heldLeg);
    return capturedMinor(held) === 0 ? zoneRefusal({ kind: 'cart' }, held) : zoneRefusal();
  }

  function setTender(tender: { method: 'cash' | 'external'; methodId?: string; amountMinor: number; reference?: string } | null) {
    if (stageNow.current.kind === 'receipt') return setError(SALE_FINISHED); // a finished sale's tender stays
    if (locked() || (tender && settleOnlyRefusal())) return;
    if (tender && finishedElsewhereNow.current !== null) return setError(SALE_FINISHED_ELSEWHERE_NOT_TAKEN);
    const taxIdsRefused = tender && taxIdsRefusal();
    if (taxIdsRefused) return setError(taxIdsRefused);
    const reasonRefused = tender && taxExemptReasonRefusal();
    if (reasonRefused) return setError(reasonRefused);
    const exemptRefused = tender && taxExemptUnavailableRefusal();
    if (exemptRefused) return setError(exemptRefused);
    const returnRefused = tender && returnRefusal();
    if (returnRefused) return setError(returnRefused);
    const carryRefused = tender && carryRefusal();
    if (carryRefused) return setError(carryRefused);
    const addressRefused = tender && tenderZoneRefusal();
    if (addressRefused) return setError(addressRefused);
    const gateRefused = tender && gateRefusal();
    if (gateRefused) return setError(gateRefused);
    // An after-close sale's money is what its closure counted, so the sale takes and gives none (ADR-077).
    if (tender && builderNow.current.getSnapshot().afterClose) return setError(AFTER_CLOSE_PAYMENTS_CHANGED);
    const builder = builderNow.current;
    for (const payment of builder.getSnapshot().payments) if (!heldLeg(payment)) { builder.removePayment(payment.id); droppedReferences.current.delete(payment.id); }
    setError(null);
    if (tender) addOne(tender, false);
  }

  /** After addTender, voidTender or removeTender, a dropped-reference message stays. Repeat the stale coupon warning unless another order finished the sale. */
  function clearStaleError() {
    const refusal = stageNow.current.kind === 'tender' && !settleOnlyNow.current && finishedElsewhereNow.current === null && returnRefusal() === null ? carryRefusal() : null;
    setError((current) => current?.startsWith(REFERENCE_DROPPED) ? current : refusal);
  }

  function markVoided(paymentId: string) {
    builderNow.current.setPaymentStatus(paymentId, 'voided');
    droppedReferences.current.delete(paymentId);
    clearStaleError();
    return true;
  }

  /** Asks `isStored`; Continue is offered only once it confirms, for this attempt, with the completion still pending. */
  function checkStored(completion: { order: Order; posOrder: PosOrder }) {
    const attempt = attempts.current;
    const isStored = opts.isStored; // a throw, even a synchronous one, counts as not stored
    if (!isStored) return;
    checking.current = completion;
    void Promise.resolve(completion.posOrder).then(isStored).catch(() => false).then((stored) => {
      if (stored === true && attempts.current === attempt && pending.current === completion) confirm(completion);
    }).finally(() => { if (checking.current === completion) checking.current = null; });
  }

  /** How long a completion may hold its register session: `saveTimeoutMs` can shorten it, never lengthen it (#3490). */
  const holdMs = () => Math.min(opts.saveTimeoutMs ?? SAVE_TIMEOUT_MS, SAVE_TIMEOUT_MS);
  /** Hands a pending completion to `onSaleCompleted`; the outcome applies only if it wasn't abandoned meanwhile. */
  async function deliver(completion: { order: Order; posOrder: PosOrder }) {
    clearHungSaveTimer();
    // Re-asks isStored every HUNG_SAVE_CHECK_MS while this save is in flight and unconfirmed, so a hung
    // post-insert step (no throw, no resolve) still offers Continue with no user action. Its own
    // `timer` handle is cleared below only while it's still the current one, so a late settle from an
    // attempt a newer sale has already superseded can never cut off that newer sale's poll (#161 review).
    const timer = opts.isStored ? setInterval(() => {
      if (checking.current === completion) return;
      if (pending.current === completion && inFlight.current && confirmed.current !== completion) checkStored(completion);
      else if (hungSaveTimer.current === timer) clearHungSaveTimer();
    }, opts.hungSaveCheckMs ?? HUNG_SAVE_CHECK_MS) : null;
    hungSaveTimer.current = timer;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const save = Promise.resolve(opts.onSaleCompleted?.(completion.posOrder));
      registerCompletion(completion.order.id, inFlight, save, { sessionId: completion.posOrder.sessionId, ms: holdMs() });
      await Promise.race([
        save.then(() => {
          if (timedOut && pending.current === completion && inFlight.current === null) finish();
        }, (error) => {
          if (timedOut && confirmed.current !== completion) saleLogger.error('onSaleCompleted failed', { orderId: completion.posOrder.id, error: error instanceof Error ? error.message : String(error) });
          throw error;
        }),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => { timedOut = true; reject(new Error('the save took too long')); }, opts.saveTimeoutMs ?? SAVE_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      if (hungSaveTimer.current === timer) clearHungSaveTimer();
      const message = error instanceof Error ? error.message : String(error);
      // Logged whatever the mount state and whether or not it's still pending (#150 review): a screen
      // unmounted mid-save (medusapos Sign out) must never lose a throw silently. Skipped only once the
      // order is confirmed stored, since a later throw on a known-safe order needs no fresh alarm.
      if (confirmed.current !== completion) {
        saleLogger.error('onSaleCompleted failed', { orderId: completion.posOrder.id, error: message });
      }
      if (pending.current === completion) {
        setError(`The sale could not be saved: ${message}`);
        checkStored(completion);
      }
      return;
    } finally { clearTimeout(timeout); }
    finish();
    function finish() {
      if (hungSaveTimer.current === timer) clearHungSaveTimer();
      if (pending.current !== completion) return;
      pending.current = null;
      droppedReferences.current.clear();
      confirm(null);
      setSaving(false);
      setHoldEnded(null);
      markDiscountsRemoved(null);
      setError(null); // every error goes, SALE_HAS_PAYMENT too: it is never shown on the receipt (#1059 review)
      stageNow.current = { kind: 'receipt', order: withSentForm(completion.order, completion.posOrder), posOrder: completion.posOrder };
      if (retry.current || liveHome.current?.open) { // an open parked copy would be on the parked list once this till is gone
        if (liveDraftId.current && liveDraftIn.current) markLeft(liveDraftIn.current, liveDraftId.current); // as in resetSale: the removal can fail
        clearLiveDraft();
      }
      setStage(stageNow.current);
    }
  }

  /**
   * Runs one complete() attempt, unless one is in flight or the receipt shows. The in-flight promise is
   * set before the attempt's first await, so a second call (a double tap) shares it and never builds a
   * second order. `.finally` clears `inFlight` only if it still holds this attempt's own promise.
   */
  function once(attempt: () => Promise<void>): Promise<void> {
    if (!inFlight.current && stageNow.current.kind !== 'receipt') {
      let end!: () => void;
      registerCompletion(builderNow.current.getSnapshot().id, inFlight, new Promise<void>(resolve => { end = resolve; }),
        { sessionId: legSessionId(), ms: holdMs() });
      const mine: Promise<void> = attempt().finally(() => {
        if (inFlight.current === mine) inFlight.current = null;
        end();
      });
      inFlight.current = mine;
    }
    return inFlight.current ?? Promise.resolve();
  }

  /** The session this tender is pinned to, as complete() stamps the order (S3). */
  const legSessionId = () => (tenderSession.current?.session ?? opts.session)?.id;

  const autosaveNow = useRef({ opts, legSessionId, queueLiveDraft, queueRemoval });
  autosaveNow.current = { opts, legSessionId, queueLiveDraft, queueRemoval };
  const lastAutosaveInputs = useRef<readonly unknown[] | null>(null);
  useEffect(() => {
    if (retry.current && (!opts.drafts || opts.autosave === false)) stopRetry();
    // This guard stands in for a deps array, following this file's effect pattern.
    // A sale with payments asks only whether there is a session: its return stores the sale at once, and a change to another one writes nothing. Without one, also whether `orders` is ready (#2898).
    const inputs = [order, stage, saving, switching, entered, discountsRemoved, ...(order.payments.length ? [!!opts.session?.id, !opts.session?.id && !!opts.orders] : [opts.drafts, opts.orders, opts.session?.id])];
    if (lastAutosaveInputs.current?.every((value, index) => value === inputs[index])) return;
    lastAutosaveInputs.current = inputs;
    const drafts = opts.drafts;
    if (!drafts || opts.autosave === false || stageNow.current.kind === 'receipt' || moving.current > 0) return;
    void queueLiveDraft(drafts);
  });

  function liveDraftFor(sale: Order, from?: NonNullable<ReturnType<typeof liveRecord>> | ParkedMarks): CopyHome & { cart: boolean } | undefined {
    const { opts: now, legSessionId } = autosaveNow.current, sessionId = legSessionId(), { registerId } = now;
    if (now.autosave === false) return;
    const money = holdsOwnMoney(sale, enteredNow.current), home = liveHome.current;
    // Without a session, a sale with a payment of its own, also a cancelled or failed one, is still written to the copy it has, a live one under its own session and register, an open one also after its last payment is gone: the copy is never old. A sale being resumed has no such copy yet, so resume() passes the `live` record of the draft it opens, or what a parked one keeps.
    if (!sessionId && money && from) return 'sessionId' in from ? { sessionId: from.sessionId, registerId: from.registerId ?? registerId, cart: false } : { open: from, cart: false };
    // #2898: a new sale has no copy yet. Only with `orders`: without it the till cannot see that a stored order already finished the sale, and a leftover copy could be saved as a second order.
    if (!sessionId && !from && money && now.drafts && now.orders && !(home && liveDraftId.current === sale.id)) return { open: { parkedBy: now.cashierRef }, cart: false };
    if (!sessionId) return home && (money || home.open) && liveDraftId.current === sale.id && now.drafts && sameDrafts(home.drafts, now.drafts) ? { ...home, cart: false } : undefined;
    if (money) return { sessionId, registerId, cart: false };
    if (now.orders && !sale.payments.length && (sale.lineItems.length || sale.fees?.length || sale.shipping?.length)) return { sessionId, registerId, cart: true };
  }

  function liveWrite(drafts: RxCollection, snapshot: Order, home: NonNullable<ReturnType<typeof liveDraftFor>>, over?: RxDocument) {
    const { order, parts, enteredPayment, discountsRemoved } = draftSnapshot(builderNow.current);
    return async () => {
      let markFailed = false;
      const at = new Date().toISOString();
      try {
        await writeOrderDraft(drafts, home.cart ? draftWithCoupons(order) : order, parts, { enteredPayment, discountsRemoved, over,
          onMarkFailure: () => { markFailed = true; },
          restart: restartLegsOf(snapshot.payments, restart.current, canLookUp),
          ...(home.open ? { parkedBy: home.open.parkedBy, open: { at, unfinished: home.open.unfinished } } : { live: { sessionId: home.sessionId, registerId: home.registerId, at } }),
        });
        if (retry.current?.id === snapshot.id) stopRetry();
        if (markFailed) retryWrite(snapshot.id);
      } catch (error) {
        if (!over) retryWrite(snapshot.id);
        throw error;
      }
    };
  }

  function queueLiveDraft(drafts: RxCollection, last = false): Promise<void> {
    const snapshot = builderNow.current.getSnapshot(), live = liveDraftFor(snapshot);
    if (!live) {
      // A copy in another collection is all that is stored of this sale: it goes when the sale ends, not now.
      if (liveDraftId.current === snapshot.id && liveDraftIn.current && sameDrafts(liveDraftIn.current, drafts)) clearLiveDraft();
      return autosaves.current;
    }
    const { sessionId } = live;
    liveDraftId.current = snapshot.id;
    liveDraftIn.current = drafts;
    liveHome.current = { ...live, drafts };
    if (live.cart) {
      if (waitingCart.current) return autosaves.current;
      const token = {};
      waitingCart.current = token;
      return queueAutosave(snapshot.id, sessionId, async () => {
        if (waitingCart.current !== token) return;
        waitingCart.current = undefined;
        if (moving.current > 0 || stageNow.current.kind === 'receipt') return;
        // A coupon re-price may have changed the generation. Save the latest cart when our turn comes.
        const { opts: now } = autosaveNow.current;
        const current = builderNow.current.getSnapshot(), latest = liveDraftFor(current);
        if (last && mountedSales.has(current.id)) return;
        if (now.drafts && latest?.cart) await liveWrite(now.drafts, current, latest)();
      });
    }
    waitingCart.current = undefined;
    const queuedGeneration = generation.current, write = liveWrite(drafts, snapshot, live);
    return queueAutosave(snapshot.id, sessionId, async () => {
      if (generation.current !== queuedGeneration || moving.current > 0) return;
      if (last && mountedSales.has(snapshot.id)) return;
      await write();
    });
  }

  function beforeCollect() {
    const drafts = opts.drafts;
    if (!drafts || opts.autosave === false || stageNow.current.kind === 'receipt' || moving.current > 0) return;
    return queueLiveDraft(drafts);
  }

  /** One press on Send: why the reader is not asked for this leg. The stored orders are read once; asked again, it looks at the leg, at the sentence shown now and at the carried coupon. */
  function collectRefusal() {
    let read = false;
    return (legId: string): string | null | Promise<string | null> => {
      const known = () => {
        const leg = builderNow.current.getSnapshot().payments.find(({ id }) => id === legId);
        if (!leg || legStatus(leg) !== 'pending') return 'cancelled';
        if (finishedElsewhereNow.current !== null) return 'finished_elsewhere';
        return carryRefusal() === null ? null : 'coupon_carry_stale';
      };
      const sale = builderNow.current.getSnapshot(), refusal = known();
      if (refusal || read || !opts.orders || !mustAskOrders(sale)) return refusal;
      read = true;
      return successorsOf(opts.orders, sale.id).then((rows) => {
        if (rows.length && builderNow.current.getSnapshot().id === sale.id) seenFinished.add(sale.id);
        const now = known();
        return rows.length && now !== 'cancelled' ? 'finished_elsewhere' : now; // before the coupon: the sale is already paid
      });
    };
  }

  function begin(method: 'cash' | 'external', options?: { session?: { id: string; sessions: RegisterSessionCollection } }, gatePassed = false) {
    if (stageNow.current.kind === 'receipt') return setError(SALE_FINISHED); // a tender gate that answers after complete()
    if (locked()) return;
    const current = builderNow.current.getSnapshot();
    if (!current.lineItems.length) return;
    const addsNone = settleOnlyNow.current || newMoneyStoppedInMotion();
    if (!addsNone && couponsUnpriced()) return setError(carryRefusalMessage() ?? COUPONS_REPRICING);
    const refused = settleOnlyNow.current ? null : returnRefusal() ?? carryRefusal(); // asked again after a tender gate
    if (refused && !addsNone) return setError(refused);
    if (afterCloseChanged(current)) return setError(AFTER_CLOSE_PAYMENTS_CHANGED);
    tenderSession.current ??= { session: options?.session ?? opts.session }; // a repeat call mid-tender keeps the pin
    const heldMinor = current.payments.reduce((sum, payment) => sum + (heldLeg(payment) && legStatus(payment) !== 'voided' && !payment.partial?.resolution ? payment.amountMinor : 0), 0);
    clearHoldEnded('payment');
    gateOwed.current = !!opts.tenderGate && !gatePassed && !settleOnlyNow.current; // before setTender, which asks it
    if (current.afterClose || addsNone || finishedElsewhereNow.current !== null) setTender(null); // its legs are all counted, or it takes no new one
    else if (heldMinor === 0) setTender(method === 'external' && current.totalMinor !== 0 ? { method, amountMinor: current.totalMinor } : null);
    else setTender(method === 'external' && current.totalMinor - heldMinor > 0 ? { method, amountMinor: current.totalMinor - heldMinor } : null);
    if (refused && (refused !== COUPON_CARRY_STALE || finishedElsewhereNow.current === null)) setError(refused); // last: setTender(null) clears the error
    stageNow.current = { kind: 'tender', method }; // 5.2 backlog F4: a same-tick setCustomer/setAddresses sees the tender
    setStage(stageNow.current);
  }

  // Keep codes with no figures after a stopped re-price so resume can price them.
  function draftWithCoupons(snapshot: Order, stale = keptCodes() && !snapshot.coupons?.length) {
    return stale ? patchSale(snapshot, { coupons: keptCoupons.current, couponPricesStale: true }) : snapshot;
  }

  /** park()'s and switchSale()'s draft write. */
  async function writeParked(drafts: NonNullable<typeof opts.drafts>, snapshot: Order): Promise<string | null> {
    const stale = keptCodes() && !snapshot.coupons?.length;
    if (stale && liveLeg()) return COUPONS_REPRICING; // a parked live leg would be re-priced on resume (as main refuses)
    const { order, parts, enteredPayment, discountsRemoved } = draftSnapshot(builderNow.current);
    await autosaves.current;
    return writeOrderDraft(drafts, draftWithCoupons(order, stale), parts, { enteredPayment, discountsRemoved, parkedBy: opts.cashierRef, restart: restartLegsOf(snapshot.payments, restart.current, canLookUp) }).then(() => null);
  }
  function writeHeld(drafts: NonNullable<typeof opts.drafts>, builder: OrderBuilder) {
    const { order, parts, enteredPayment, discountsRemoved } = draftSnapshot(builder);
    return writeOrderDraft(drafts, order, parts, { enteredPayment, discountsRemoved, parkedBy: opts.cashierRef, restart: restartLegsOf(order.payments, restart.current, canLookUp) });
  }
  /** complete()'s way out for a cart whose money another record already holds: its draft is removed and an empty sale starts. False when the cart was replaced meanwhile. */
  async function clearFinishedCopy() {
    const builder = builderNow.current;
    try { await (await opts.drafts?.findOne(builder.getSnapshot().id).exec())?.remove(); } catch { /* The stored order already records the money. */ }
    if (builderNow.current !== builder) return false;
    inFlight.current = null;
    resetSale();
    return true;
  }
  /**
   * The way out of a copy that these stored orders finished, as the sentence for the cashier. A payment they do not hold keeps the copy
   * as it is; otherwise the copy is cleared. Null when the cart was replaced meanwhile.
   */
  async function leaveFinishedCopy(builder: OrderBuilder, successors: readonly PosOrder[]): Promise<string | null> {
    if (builderNow.current !== builder) return null;
    if (enteredNow.current && unmatchedEntry(builder.getSnapshot(), enteredNow.current, successors)) return enteredSentence();
    const sentence = giveBackSentence(builder.getSnapshot(), successors);
    if (sentence) return sentence;
    return await clearFinishedCopy() ? SALE_FINISHED_ELSEWHERE : null;
  }
  async function finishElsewhere(builder: OrderBuilder, rows: PosOrder[]) {
    const sentence = await leaveFinishedCopy(builder, rows);
    if (builderNow.current === builder) seenFinished.add(builder.getSnapshot().id);
    setSaving(false);
    if (sentence) setError(sentence);
  }
  /** This till's register session, only while its stored copy is open. */
  async function openSessionId() {
    const { session } = opts;
    return session && (await readSession(session.sessions, session.id))?.status === 'open' ? session.id : undefined;
  }
  /** #3215: a refused order's payment is given back or cancelled in the session that took it. One taken in no session needs none, except on an unknown_variant sale. */
  function sessionAllows(takenIn: string | undefined, openId: string | undefined) {
    return takenIn === undefined ? builderNow.current.getSnapshot().reopenedFor !== 'unknown_variant' : takenIn === openId;
  }
  /** The live sale holds a payment in motion, and another order may already have finished it. */
  function finishedInMotion() { const sale = builderNow.current.getSnapshot(); return mustAskOrders(sale) && paymentInMotion(sale); }
  /** `cancelReopenedHold` and `releaseReopenedHold`: the same way out, before the reader or the refused order is touched. Undefined with no successor. */
  async function finishedHoldCopy(orders: RxCollection<PosOrder>, builder: OrderBuilder) {
    const sale = builder.getSnapshot(), successors = canBeFinishedElsewhere(sale) ? await successorsOf(orders, sale.id) : [];
    return successors.length ? leaveFinishedCopy(builder, successors) : undefined;
  }
  /** complete()'s read for a copy with a payment in motion; a second press on the same copy shares it. */
  const asking = useRef<{ builder: OrderBuilder; answer: Promise<void> } | null>(null);
  /**
   * complete() on a copy with a payment in motion: never an order, only what the cashier is told. The read holds no lock, so the
   * reader's answer is still recorded (`setTenderStatus` refuses while `locked()`), and the sentence is about the sale after it.
   */
  function answerInMotion(orders: RxCollection<PosOrder>): Promise<void> {
    const builder = builderNow.current;
    if (asking.current?.builder === builder) return asking.current.answer;
    const answer = async () => {
      let successors: PosOrder[] = [], failed: string | null = null;
      try { successors = await successorsOf(orders, builder.getSnapshot().id); }
      catch (error) { failed = `The sale could not be saved: ${(error as Error).message}`; }
      if (builderNow.current !== builder || unmounted.current || locked()) return;
      const sale = builder.getSnapshot();
      if (successors.length) seenFinished.add(sale.id);
      const sentence = failed ?? (successors.length
        ? enteredNow.current && unmatchedEntry(sale, enteredNow.current, successors) ? enteredSentence() : giveBackSentence(sale, successors)
        : settleOnlyNow.current ? settleOnlySentence(sale) : enteredSentence() ?? (paymentInMotion(sale) ? PAYMENT_IN_MOTION : null));
      if (sentence) return setError(sentence);
      if (!successors.length) return setError((current) => current === PAYMENT_IN_MOTION ? null : current);
      if (registerClosing()) return setError(REGISTER_CLOSING);
      // The payment was voided meanwhile: the copy is cleared under complete()'s own lock.
      await once(async () => {
        setSaving(true);
        const left = await leaveFinishedCopy(builder, successors);
        setSaving(false); if (left) setError(left);
      });
    };
    const mine = { builder, answer: answer().finally(() => { if (asking.current === mine) asking.current = null; }) };
    asking.current = mine;
    return mine.answer;
  }
  function payBackDraft() {
    const snapshot = builderNow.current.getSnapshot();
    if (snapshot.reopenedFor !== 'unknown_variant') return false;
    const live = snapshot.payments.filter(isLiveLeg);
    return live.length > 0 && live.every((leg) => leg.reopened === true);
  }
  /** #3215: the provider says it already took every reader payment that still counts on this sale. */
  function readerPaymentTaken() {
    const held = builderNow.current.getSnapshot().payments.filter((leg) => countsTowardPaid(leg) && !leg.locked && leg.captureMode === 'server');
    return held.length > 0 && held.every((leg) => takenHolds.current.has(leg.id));
  }
  /**
   * True when `complete()` refuses the sale's rounding entries. Desk ruling Q13 (c): a reopened sale's old entries need the capability,
   * or finalize throws raw text. A coupon_invalid or total_mismatch sale's must also be the ones its lower total gives: the reopen
   * keeps them when it can't re-work them.
   */
  function roundingRefused(sale: Order, payBack: ReturnType<typeof payBackPlan>) {
    const goneVariant = sale.reopenedFor === 'unknown_variant', canRound = opts.capabilities?.cashRounding === true;
    if (!sale.cashRoundings?.length || !(goneVariant || sale.payments.some((leg) => leg.reopened && countsTowardPaid(leg)))) return false;
    if (!canRound || goneVariant || !payBack) return !canRound;
    const reworked = reworkCashRounding(sale, opts.paymentMethods ?? defaultPaymentMethods(), canRound);
    return 'refusal' in reworked || !sameRoundings(reworked.entries, sale.cashRoundings);
  }
  function discardPlan(payments: Parameters<typeof planDiscardPayBack>[0]) {
    const methods = opts.paymentMethods ?? defaultPaymentMethods(), goneVariant = builderNow.current.getSnapshot().reopenedFor === 'unknown_variant';
    const plan = planDiscardPayBack(payments, methods, goneVariant ? undefined : { capturedReaderIds: takenHolds.current });
    if ('refusal' in plan) {
      const leg = payments.find((payment) => payment.id === plan.paymentId)!;
      return { refusal: plan.refusal === 'server_leg' ? DISCARD_SERVER_LEG : discardLegNotRefundable(payBackDescriptor(methods, leg)?.title) };
    }
    return { cuts: plan.cuts, totalMinor: plan.cuts.reduce((sum, cut) => sum + cut.minor, 0) };
  }
  /** Preview the full pay-back or its refusal for the discard confirmation dialog. */
  function discardPayBack(): { cuts: PayBackCut[]; totalMinor: number } | { refusal: string } | null {
    const snapshot = builderNow.current.getSnapshot();
    if (snapshot.reopenedFor !== 'unknown_variant') {
      // #3215: only when complete() can't finish the sale and nothing on it can be given back or cancelled first.
      if (stageNow.current.kind === 'receipt' || !holdsOnlyReopenedMoney(snapshot)) return null;
      const payBack = payBackPlan(snapshot, opts.paymentMethods ?? defaultPaymentMethods());
      if (!payBack || !('refusal' in payBack || roundingRefused(snapshot, payBack))) return null;
      const plan = discardPlan(snapshot.payments);
      return plan.refusal !== undefined ? null : plan;
    }
    if (!payBackDraft() || goneLineWayOut(snapshot) !== 'discard') return null;
    return snapshot.afterClose ? { refusal: REOPEN_SESSION_CLOSED } : discardPlan(snapshot.payments);
  }
  function payBackRemoval(lineId: string): string | null {
    if (busy() || moving.current > 0) return SALE_SAVING;
    if (stageNow.current.kind === 'receipt') return SALE_FINISHED;
    const builder = builderNow.current, snapshot = builder.getSnapshot();
    if (snapshot.coupons?.length || snapshot.discounts.some((discount) => discount.couponCode !== undefined) || carriedCoupon()) return REOPEN_COUPON_LINES;
    if (snapshot.afterClose) return liveLegRefusal() ?? SALE_HAS_PAYMENT;
    const target = snapshot.lineItems.find((item) => item.id === lineId);
    // #1816: while a line is marked gone, only a marked line comes off; with none marked, removal is as before.
    if (target && target.unavailable !== true && snapshot.lineItems.some((line) => line.unavailable === true)) return REOPEN_LINE_STILL_SOLD;
    const before = result.removal('line', lineId);
    if (!before) return null;
    builder.removeItem(lineId);
    const refuse = (message: string) => { builder.restoreItem('line', before.item, before.index); return message; };
    const sale = builder.getSnapshot(), methods = opts.paymentMethods ?? defaultPaymentMethods();
    const reworked = reworkCashRounding(sale, methods, opts.capabilities?.cashRounding === true);
    if ('refusal' in reworked) return refuse(reworked.refusal === 'last_line' ? REOPEN_LAST_LINE : REOPEN_ROUNDING_CHANGED);
    if ('refusal' in reworked.plan) return refuse(reworked.plan.refusal === 'server_leg' ? REOPEN_SERVER_LEG
      : reopenLegNotRefundable(reworked.blocker && payBackDescriptor(methods, reworked.blocker)?.title));
    if (!sameRoundings(reworked.entries, sale.cashRoundings ?? [])) builder.setCashRoundings(reworked.entries);
    clearStaleError();
    return null;
  }
  // addTender returns a leg id or null. Its caller settling an entry also needs the refusal synchronously.
  let tenderRefusal: string | null = null;
  function refuseTender(message: string) { tenderRefusal = message; setError(message); return null; }
  // The payment settleEnteredPayment() records: its money was taken before the restart, so a sale finished elsewhere takes it, to be given back.
  let enteredTender: object | null = null;
  const result = {
    order, stage, error,
    enteredPayment: entered ? { method: entered.method, methodId: entered.methodId, amountMinor: entered.amountMinor, sentence: enteredNotCompleted(enteredAmount(entered)) } : null,
    /** What Complete would tell the cashier of a reopened sale that another order finished, live and without a press; null otherwise. While it is set `collectTerminalLeg` does not ask the reader, and `addTender` and `setTender` refuse cash and a card recorded by hand with `SALE_FINISHED_ELSEWHERE_NOT_TAKEN`. A payment entered before a restart can still be recorded with `settleEnteredPayment(true)`, to be given back. */
    finishedElsewhere,
    /** The sale stands at the figures it was parked with, which are not today's: only its payments can be settled, then it is parked again. */
    settleOnly,
    /** Ids of the payments taken on this copy that the order in `finishedElsewhere` holds too: nothing to void or give back. Empty while that is null. */
    heldElsewhere,
    /** Set when a sale was restored after restart with a payment that stands (not cancelled, failed or only filled in) or an entered one not completed. Cleared for good once it holds neither, when another sale is opened, or by dismissRestored(). */
    restored,
    /** Restored server legs awaiting a store check before completion, or with an unknown outcome that bars local void. */
    restartLegs: restartLegsOf(order.payments, restart.current, canLookUp),
    /** Dismiss the notice that this sale was restored after restart. */
    dismissRestored() { setRestored(null); },
    /** #2497: the live drafts this sale's mount scan moved to Unfinished (parked), each with why it was not brought back; empty when none. The scan waits for a session id. Also, with or without a session, each open copy still stored after the start-up check, once per page load (#2898). Cleared only by dismissDemoted(). */
    demoted,
    /** Dismiss the notice that the mount scan moved drafts to Unfinished. */
    dismissDemoted() { setDemoted([]); },
    /** #3614: what new store settings took off this sale while it had no products: `discount` when an order discount went, and the codes of the coupons that went, in the order they were put on. Null when nothing did. The notice is kept in the sale's stored copy and stays on screen until dismissDiscountsRemoved(), another sale or the receipt. */
    discountsRemoved,
    /** Dismiss the notice that new store settings removed a discount or a coupon. */
    dismissDiscountsRemoved() { markDiscountsRemoved(null); },
    addresses, addressSource: order.addressSource ?? (addresses.billing || addresses.shipping ? 'customer' as const : undefined),
    /** Last backorder warning after an add or quantity raise past stock on a notify product with preventOverselling on. Never cleared; compare seq for the host-placed toast (A2). */
    warning,
    /** Last successful discardAndPayBack(), for the host-placed PaidBackToast; never cleared, compare seq */
    paidBack,
    idle,
    /** #722: the address the sale's customer is taxed by (WooCommerce's `tax_based_on`), for a "Tax based on" panel; undefined without `taxContextFor`. */
    taxLocation,
    /** The store's capabilities as passed in: a component offers fees, shipping and custom lines
     * only when `orderCreate >= 5`, and their tax status and class only as `lineTax` allows. */
    capabilities: opts.capabilities,
    /** A line may be a returned item now: the `returnLines` option is on and the store declares the capability. */
    returnLines: allowReturnLines(),
    /** uvp4c: the payment methods line removal and finalize plan a pay-back with (`opts.paymentMethods`, else the defaults); the tender pane plans from it. */
    paymentMethods: opts.paymentMethods ?? defaultPaymentMethods(),
    earlierCash: opts.earlierCash,
    /** A completion is pending (see `complete()`): the sale is locked, and the UI offers Retry. */
    saving,
    /** The failed save's order is confirmed stored (see `isStored`): the UI also offers Continue (`continueSale()`). */
    canContinue,
    /** #2036: `park`, `resume` or `switchSale` is in flight (unlike `saving`, which is a completion). Lock anything that unmounts the sale (Sign out, Hand over) on `saving || switching`. */
    switching,
    /** Adds one more on the matching line when exactly one line matches, otherwise starts a new line.
     * `separate: true` always starts a new line. Returns that line's id, or the refusal `error` now shows.
     * On the receipt it starts the next sale first (v2 #2861). */
    add(entry: CatalogueEntry<any>, traits: ProductTraits<any>, options?: { separate?: boolean }): { lineId: string } | string {
      if (stageNow.current.kind === 'receipt') {
        resetSale();
        if (stageNow.current.kind === 'receipt') return SALE_SAVING; // resetSale refused, with this as its error
      }
      const held = editRefusal(); if (held) return held;
      const builder = builderNow.current;
      try {
        assertForSale(entry, traits, madeWith.current.currency);
        if (builder.getSnapshot().taxExempt) {
          const inclusive = resolvePrice(entry.variant.prices, madeWith.current.currency)?.current.taxInclusive;
          if (inclusive !== undefined && inclusive !== builder.getSnapshot().pricesIncludeTax) {
            setError(TAX_EXEMPT_CONVERTED_LINE); return TAX_EXEMPT_CONVERTED_LINE;
          }
        }
        const known = new Set(builder.getSnapshot().lineItems.map((line) => line.id));
        const productId = Number(traits.getId(entry.product));
        if (Number.isSafeInteger(productId) && productId >= 0) {
          const ids = productCategories(entry.product, traits).map(({ id }) => ({ id: Number(id) })).filter(({ id }) => Number.isSafeInteger(id));
          if (ids.length) categories.current.set(productId, ids);
        }
        let pendingWarning: 'backorder' | null = null;
        const entryStock = opts.stockFor?.(entry.variant.id) ?? entry.variant.stock;
        if (settings.preventOverselling) {
          const stock = entryStock, requested = unitsInPool(poolOf(entry.variant.id, entry.variant.stock?.poolId), undefined, entry.variant.id) + 1;
          const refused = stockRefusal(stock, requested, entryLineName(entry, traits));
          if (refused) { stockRefused.current = refused; setError(refused); return refused; }
          pendingWarning = stockWarning(stock, requested);
        }
        const lineId = addEntryToCart(builder, entry, traits, madeWith.current.currency, entryStock?.poolId, options);
        // A new line whose id or v3 tax code finalize would refuse is taken off at once, in finalize's
        // message shape; finalize stays the backstop.
        const line = builder.getSnapshot().lineItems.find((item) => item.id === lineId && !known.has(item.id));
        const name = line && `"${cutText(line.name, MESSAGE_NAME_MAX)}"`;
        const taxLines = line && (opts.capabilities?.orderCreate ?? 1) >= 3 ? line.taxLines : [];
        const refused = line && [line.variantId !== undefined ? referenceError(`${name}: the variant id`, line.variantId)
          : referenceError(`${name}: the product id`, line.productId),
        ...taxLines.map((tax) => referenceError(`${name}: the tax code`, tax.code))].find((message) => message !== null);
        if (refused) { builder.removeItem(lineId); setError(refused); return refused; }
        if (pendingWarning === 'backorder') warn(entryLineName(entry, traits));
        setError(null);
        clearHoldEnded('item');
        return { lineId };
      } catch (error) {
        if (!(error instanceof CartError)) throw error;
        setError(error.message);
        return error.message;
      }
    },
    /** Sets a line's quantity (a finite 0 or less removes it; a positive part or non-finite quantity is refused with INVALID_QUANTITY); returns the refusal `error` now shows, or null. While `returnLines` is true, a whole -1 or less makes it a returned line (refused with RETURN_WITH_COUPON while a coupon is on the sale) and a negative part quantity is refused. With the store's `preventOverselling` and `stockFor`, a raise beyond the variant's stock is refused and the line is left as it was. */
    setQuantity(lineId: string, quantity: number): string | null {
      const held = editRefusal(); if (held) return held;
      const refuse = (message: string) => { stockRefused.current = message; setError(message); return message; };
      if (!Number.isFinite(quantity) || (quantity > 0 && !isValidQuantity(quantity))
        || (quantity < 0 && allowReturnLines() && !isReturnQuantity(quantity))) return refuse(INVALID_QUANTITY);
      if (quantity < 0 && allowReturnLines() && couponOnSale()) return refuse(RETURN_WITH_COUPON);
      const line = builderNow.current.getSnapshot().lineItems.find((item) => item.id === lineId);
      let pendingWarning: 'backorder' | null = null;
      if (settings.preventOverselling && opts.stockFor && line && !line.custom && line.variantId !== undefined && quantity > 0 && quantity > line.quantity) {
        const stock = opts.stockFor(line.variantId);
        const requested = unitsInPool(poolOf(line.variantId, line.stockPoolId), lineId) + quantity;
        const refused = stockRefusal(stock, requested, line.name);
        if (refused) return refuse(refused);
        pendingWarning = stockWarning(stock, requested);
      }
      try { builderNow.current.updateQuantity(lineId, quantity); }
      catch (error) { if (error instanceof RangeError) return refuse(error.message); throw error; } // a returned line with a negative price
      if (pendingWarning === 'backorder' && line) warn(line.name);
      setError((current) => current !== null && current === stockRefused.current ? null : current); // any other error stays
      return null;
    },
    /** v2's cart Split: a line of quantity N becomes N lines of 1. Returns the refusal to show (SPLIT_FIXED_DISCOUNT, SPLIT_PART_QUANTITY), or null. */
    splitLine(lineId: string): string | null {
      const held = editRefusal(); if (held) return held;
      try { builderNow.current.splitLine(lineId); return null; }
      catch (error) { if (error instanceof RangeError) return error.message; throw error; }
    },
    /** ADR-075: adds a fee; returns its id or the builder's refusal. */
    addFee(input: ChargeInput): { id: string } | string {
      const held = editRefusal(); if (held) return held;
      const { storeLineId: _storeLineId, ...charge } = input;
      return refusalOf(() => ({ id: builderNow.current.addFee(charge) }));
    },
    /** ADR-075: updates a fee; returns a refusal or null. */
    updateFee(id: string, patch: Partial<ChargeInput>): string | null {
      const held = editRefusal(); if (held) return held;
      return refusalOf(() => { builderNow.current.updateFee(id, patch); return null; });
    },
    /** ADR-075: removes a fee; returns a refusal or null. */
    removeFee(id: string): string | null {
      const held = editRefusal(); if (held) return held;
      return refusalOf(() => { builderNow.current.removeFee(id); return null; });
    },
    /** ADR-075: adds shipping; returns its id or the builder's refusal. */
    addShipping(input: ChargeInput & { methodId?: string }): { id: string } | string {
      const held = editRefusal(); if (held) return held;
      const { storeLineId: _storeLineId, ...charge } = input;
      return refusalOf(() => ({ id: builderNow.current.addShipping(charge) }));
    },
    /** ADR-075: updates shipping; returns a refusal or null. */
    updateShipping(id: string, patch: Partial<ChargeInput & { methodId?: string }>): string | null {
      const held = editRefusal(); if (held) return held;
      return refusalOf(() => { builderNow.current.updateShipping(id, patch); return null; });
    },
    /** ADR-075: removes shipping; returns a refusal or null. */
    removeShipping(id: string): string | null {
      const held = editRefusal(); if (held) return held;
      return refusalOf(() => { builderNow.current.removeShipping(id); return null; });
    },
    /** ADR-075: adds a distinct custom product line; returns its id or the builder's refusal. A `virtual` or `downloadable`
     * fact needs order.create 14 and the store's `customLineFacts` listing it, else CUSTOM_FACT_REFUSED (ADR-099). */
    addCustomLine({ virtual, downloadable, ...input }: { name: string; priceMinor: number; quantity?: number; taxClass?: string; taxStatus?: 'taxable' | 'none'; sku?: string;
      virtual?: boolean; downloadable?: boolean }): { id: string } | string {
      const held = editRefusal(); if (held) return held;
      const unrecorded = factRefusal({ virtual, downloadable }); if (unrecorded) return unrecorded;
      if ((input.quantity ?? 1) < 0 && allowReturnLines() && couponOnSale()) return RETURN_WITH_COUPON;
      return refusalOf(() => ({ id: builderNow.current.addLine({ ...input, custom: true, productId: `custom:${uuidv7()}`,
        ...(virtual ? { virtual: true as const } : {}), ...(downloadable ? { downloadable: true as const } : {}),
        unitPrice: { amount: input.priceMinor, currency: madeWith.current.currency.toUpperCase() } }) }));
    },
    /** Sets a line's unit price, as typed by the cashier, in minor units of its own tax mode, recomputing discounts and tax; `resume()` keeps it (ADR-110). Returns a refusal or null.
     * Pass `typed: false` when the app sets a price nobody typed, such as one it restores: `resume()` then moves it to today's price, unless a cashier typed one on the line before. */
    setUnitPrice(lineId: string, amountMinor: number, options?: { typed?: boolean }): string | null {
      const held = editRefusal(); if (held) return held;
      try {
        builderNow.current.setUnitPrice(lineId, amountMinor, { typed: options?.typed !== false });
        return null;
      } catch (error) {
        if (error instanceof RangeError || (error instanceof Error && error.message === `Unknown line ${lineId}`)) return error.message;
        throw error;
      }
    },
    /**
     * ADR-092 6b/6c: edits a cart line's `name`, `sku` or `regularUnitPriceMinor` (`null` removes it); the regular price is
     * the "was" price that receipts print and order.create 6+ sends. Cart only; returns a refusal or null: editRefusal's
     * refusals first (SALE_SAVING, SALE_FINISHED, SALE_HAS_PAYMENT), then LINE_EDIT_REFUSED for any other stage outside the cart.
     * A custom line also takes `taxStatus`, `taxClass` (`null`: the standard class), `virtual` and `downloadable`; a fact the
     * store does not record is refused with CUSTOM_FACT_REFUSED, as in `addCustomLine`.
     */
    updateLine(lineId: string, patch: Parameters<OrderBuilder['updateLine']>[1]): string | null {
      const held = editRefusal(); if (held) return held;
      if (stageNow.current.kind !== 'cart') return LINE_EDIT_REFUSED;
      const unrecorded = factRefusal(patch); if (unrecorded) return unrecorded;
      try {
        builderNow.current.updateLine(lineId, patch);
        return null;
      } catch (error) {
        if (error instanceof RangeError || (error instanceof Error && error.message === `Unknown line ${lineId}`)) return error.message;
        throw error;
      }
    },
    remove(lineId: string) {
      if (!settleOnlyNow.current && !enteredNow.current && payBackDraft()) { const refusal = payBackRemoval(lineId); if (refusal) setError(refusal); }
      else if (!editRefusal()) builderNow.current.removeItem(lineId);
    },
    /** #1095: the line, fee or shipping line `id` as it is now, taken before a remove for `restore()`; null when it is not there. */
    removal(kind: SaleRemoval['kind'], id: string): SaleRemoval | null {
      const order = builderNow.current.getSnapshot();
      const list: readonly (LineItem | ChargeLine)[] = kind === 'line' ? order.lineItems : kind === 'fee' ? order.fees ?? [] : order.shipping ?? [];
      const index = list.findIndex((item) => item.id === id);
      return index < 0 ? null : { kind, id, item: list[index], index, orderId: order.id, taxContext: taxNow.current.taxContext, epoch: removalEpoch.current };
    },
    /** #1095, v2's Undo: puts a removal back at its old index (clamped); returns a refusal or null. Any customer change, a re-tax, a reset (park, resume, new sale) or the receipt voids it (RESTORE_STALE).
     * With `preventOverselling`, a line the stock no longer covers is refused with the stock message. */
    restore(removal: SaleRemoval): string | null {
      const held = editRefusal(); if (held) return held;
      const order = builderNow.current.getSnapshot();
      if (stageNow.current.kind !== 'cart' || removal.orderId !== order.id || removal.epoch !== removalEpoch.current
        || removal.taxContext !== taxNow.current.taxContext) return RESTORE_STALE;
      const ids = [removal.item, ...(removal.kind === 'line' ? (removal.item as LineItem).discounts : [])].map((entry) => entry.id);
      if ([...order.lineItems.flatMap((li) => [li, ...li.discounts]), ...order.fees ?? [], ...order.shipping ?? [], ...order.discounts, ...order.payments]
        .some((entry) => ids.includes(entry.id))) return RESTORE_STALE; // already back
      const line = removal.kind === 'line' ? removal.item as LineItem : undefined;
      if (line && line.quantity < 0 && couponOnSale()) return RETURN_WITH_COUPON;
      let pendingWarning: 'backorder' | null | undefined; // undefined when stock was not checked
      if (settings.preventOverselling && opts.stockFor && line && line.quantity > 0 && !line.custom && line.variantId !== undefined) {
        const stock = opts.stockFor(line.variantId);
        const requested = unitsInPool(poolOf(line.variantId, line.stockPoolId), undefined, line.variantId) + line.quantity;
        const refused = stockRefusal(stock, requested, line.name);
        if (refused) { stockRefused.current = refused; setError(refused); return refused; }
        pendingWarning = stockWarning(stock, requested);
      }
      builderNow.current.restoreItem(removal.kind, removal.item, removal.index);
      if (pendingWarning === 'backorder' && line) warn(line.name);
      if (pendingWarning !== undefined) setError((current) => current !== null && current === stockRefused.current ? null : current);
      return null;
    },
    /** A line's discount, or the order's without a line; returns the refusal to show, or null once applied. */
    applyDiscount(lineId: string | null, discount: Discount): string | null {
      const held = editRefusal(); if (held) return held;
      if ((opts.capabilities?.orderCreate ?? 1) < 2) return DISCOUNTS_UNSUPPORTED;
      const builder = builderNow.current;
      const applied = (snapshot: Order) => lineId === null ? snapshot.discounts
        : snapshot.lineItems.find((line) => line.id === lineId)?.discounts ?? [];
      const before = new Set(applied(builder.getSnapshot()).map((entry) => entry.id));
      if (lineId === null) builder.applyOrderDiscount(discount);
      else builder.applyLineDiscount(lineId, discount);
      // TallyUI caps a fixed amount at what is left; refuse it instead of showing more off than comes off.
      const added = applied(builder.getSnapshot()).find((entry) => !before.has(entry.id));
      if (added?.type === 'fixed' && added.amountMinor < added.value) {
        builder.removeDiscount(added.id);
        return `The discount is more than the ${lineId === null ? 'order' : 'line'}`;
      }
      return null;
    },
    removeDiscount(id: string) { if (!editRefusal()) builderNow.current.removeDiscount(id); },
    /** ADR-077: looks up, checks and applies a discount code through the platform's discount codes; resolves to the refusal to show, or null once applied. */
    async applyCoupon(code: string): Promise<string | null> {
      return (await result.applyCouponDetailed(code))?.refusal ?? null;
    },
    /**
     * ADR-102: applyCoupon, resolving to the refusal as a CouponRefusal (or null once applied): `refusal` is the same English
     * applyCoupon gives; `code` and `params`, when the platform's discount codes give them, let a UI translate it.
     */
    async applyCouponDetailed(code: string): Promise<CouponRefusal | null> {
      const held = editRefusal(); if (held) return { refusal: held };
      if (builderNow.current.getSnapshot().taxExempt && opts.capabilities?.taxExemptCoupons !== true) return { refusal: TAX_EXEMPT_COUPONS };
      if (holdsReturn()) return { refusal: COUPON_WITH_RETURN };
      if (carriedCoupon()) return { refusal: COUPON_CARRIED };
      if (keptCodes()) return { refusal: COUPONS_REPRICING };
      const codes = codesFor();
      if (!codes) return { refusal: COUPONS_UNSUPPORTED };
      const builder = builderNow.current, normalized = code.trim().toLowerCase();
      if (!normalized) return { refusal: COUPON_CODE_EMPTY };
      const result = await codes.find(normalized, discountState(builder.getSnapshot(), applied.current));
      if ('refusal' in result) return result;
      const heldNow = editRefusal(); if (heldNow) return { refusal: heldNow };
      if (builderNow.current.getSnapshot().taxExempt && opts.capabilities?.taxExemptCoupons !== true) return { refusal: TAX_EXEMPT_COUPONS };
      if (builderNow.current !== builder || stageNow.current.kind === 'receipt') return { refusal: COUPON_SALE_CHANGED };
      if (holdsReturn()) return { refusal: COUPON_WITH_RETURN }; // returned while the code was looked up
      const refusal = codes.check(normalized, result.found, discountState(builder.getSnapshot(), applied.current));
      if (refusal !== null) return asCouponRefusal(refusal);
      const next = new Map([...applied.current, [normalized, result.found]]);
      const refused = refusalOf(() => { codes.apply(builder, discountState(builder.getSnapshot(), next)); return null; });
      if (refused !== null) return { refusal: refused };
      applied.current.set(normalized, result.found);
      appliedWith.current = codes;
      generation.current++;
      setError(null);
      return null;
    },
    /** Removes an applied coupon; returns the refusal to show, or null once removed. */
    removeCoupon(code: string): string | null {
      const held = editRefusal(); if (held) return held;
      if (carriedCoupon()) return COUPON_CARRIED;
      if (keptCodes()) return COUPONS_REPRICING;
      const normalized = code.trim().toLowerCase();
      if (!applied.current.has(normalized)) return null;
      const remaining = new Map(applied.current); remaining.delete(normalized);
      appliedWith.current!.apply(builderNow.current, discountState(builderNow.current.getSnapshot(), remaining));
      applied.current.delete(normalized);
      generation.current++;
      return null;
    },
    /** TallyUI#710: true while the sale prices its store-priced coupons again; tender is refused with COUPONS_REPRICING meanwhile. */
    couponsRepricing,
    /** Prices the sale's coupons again now, as Retry after a transient refusal; resolves to the refusal or error it set, or null. */
    async repriceCoupons(): Promise<string | null> {
      const held = editRefusal(); if (held) return held; // a re-price moves the total
      if (!appliedWith.current || !applied.current.size) return null;
      return reprice();
    },
    /** The sale's note, kept on the open sale (parked and resumed with it, cleared by newSale) and sent as order.create v7's note (ADR-083). */
    setNote(note: string) {
      if (stageNow.current.kind === 'receipt') return setError(SALE_FINISHED);
      if (!locked() && !settleOnlyRefusal()) builderNow.current.setNote(note);
    },
    /** the picked customer reaches the server as order.create v3's customer.customerId */
    setCustomer(picked: CustomerSummary | null) {
      if (stageNow.current.kind === 'receipt') return setError(SALE_FINISHED);
      if (locked() || settleOnlyRefusal()) return;
      // A searched customer's email or id the server would refuse never reaches the sale; the customer stays as it was.
      const refused = picked && customerRefusal(picked);
      if (refused) return setError(refused);
      // #1064: so do tax ids setTaxIds would refuse; the clean list is the one stored.
      const own = picked && ownTaxIds(picked, builderNow.current.getSnapshot().storeOrder !== undefined);
      const taxIds = own?.taxIds?.length ? cleanTaxIds(own.taxIds) : undefined;
      if (taxIds === null) return setError(TAX_IDS_INVALID);
      const customer = own && taxIds ? { ...own, taxIds } : own;
      // #722: the sale's rates and its customer always agree, so a customer with other rates is refused once they are fixed.
      if (!retaxFor(customer)) {
        const same = opts.taxContextFor?.(customer);
        if (same && same.taxContext !== taxNow.current.taxContext) return setError(CUSTOMER_RETAX_REFUSED);
        const current = builderNow.current.getSnapshot(), { payments } = current;
        if ((stageNow.current.kind !== 'cart' || capturedMinor(payments) !== 0 || payments.some(isInMotion))
          && !sameAddresses(saleAddresses(current), saleAddresses({ customer }))) return setError(ADDRESS_CHANGE_REFUSED);
        // Same rates: the address now matched is this customer's (a guest's is the base), so finalize never names one they lack.
        if (same) taxNow.current = same;
        builderNow.current.setCustomer(customer);
        if (current.addresses) builderNow.current.setAddresses(null, 'customer');
      }
      removalEpoch.current++;
      setError((current) => current !== null && (CUSTOMER_REFUSALS.includes(current) || current === CUSTOMER_RETAX_REFUSED || current === TAX_IDS_INVALID) ? null : current); // any other error stays
    },
    /**
     * Replaces the sale's addresses (`undefined` removes one) and re-taxes like `setCustomer`; refuses once money is live (Q7.4).
     */
    setAddresses(billing: CustomerAddress | undefined, shipping: CustomerAddress | undefined): boolean {
      if (locked() || settleOnlyRefusal()) return false;
      const { customer, payments } = builderNow.current.getSnapshot();
      // Q7.4: refused outside the cart or with money live, even for an address with the same rates.
      if (!(billing === undefined && shipping === undefined && zoneRefusal() !== null)
        && (stageNow.current.kind !== 'cart' || capturedMinor(payments) !== 0 || payments.some(isInMotion))) {
        setError(ADDRESS_CHANGE_REFUSED);
        return false;
      }
      const entered = customer || billing || shipping ? { ...(billing ? { billing } : {}), ...(shipping ? { shipping } : {}) } : undefined;
      const next = opts.taxContextFor?.(taxInput(customer, entered));
      if (next?.unknown && (billing || shipping) && (capabilitiesNow.current?.orderCreate ?? 0) >= UNTAXED_ADDRESS_ORDER_CREATE_VERSION) {
        setError(ADDRESS_ZONE_UNKNOWN);
        return false;
      }
      if (!retaxFor(customer, entered, 'entered')) {
        const same = opts.taxContextFor?.(taxInput(customer, entered));
        if (same && same.taxContext !== taxNow.current.taxContext) { setError(ADDRESS_CHANGE_REFUSED); return false; }
        if (same) taxNow.current = same;
        builderNow.current.setAddresses(entered ?? null, 'entered');
      }
      removalEpoch.current++;
      setError((current) => current === ADDRESS_CHANGE_REFUSED || current === ADDRESS_ZONE_UNKNOWN ? null : current); // any other error stays
      return true;
    },
    /** Replaces the picked customer's tax ids on this sale (`[]` removes them). Returns false for a guest sale;
     *  refuses once the sale left the cart, and refuses an invalid list (ADR-092 6a). It does not re-tax, and it does
     *  not save them to the customer (an app does that with the connector's `updateCustomer`). */
    setTaxIds(taxIds: CustomerTaxId[]): boolean {
      if (locked() || settleOnlyRefusal()) return false;
      const { customer, payments, storeOrder } = builderNow.current.getSnapshot();
      if (customer === null) return false;
      if (stageNow.current.kind !== 'cart' || capturedMinor(payments) !== 0 || payments.some(isInMotion)) { setError(TAX_IDS_CHANGE_REFUSED); return false; }
      const cleaned = cleanTaxIds(taxIds);
      if (!cleaned) { setError(TAX_IDS_INVALID); return false; }
      const { taxIds: present, taxIdSource, ...rest } = customer;
      // An existing mark tells us the store copies ids even when settings are missing, so a removal must still be sent.
      const copied = !storeOrder && (capabilitiesNow.current?.customerTaxIdsCopied === true || taxIdSource !== undefined);
      // The same list again leaves the ids the customer's own. One left out because it did not clean is not known here, so [] removes it.
      const same = JSON.stringify(cleaned) === JSON.stringify(present ?? []) && !(taxIdSource === 'customer' && !present);
      if (!copied || !same) builderNow.current.setCustomer({ ...rest, ...(cleaned.length ? { taxIds: cleaned } : {}), ...(copied ? { taxIdSource: 'sale' as const } : {}) });
      removalEpoch.current++;
      setError((current) => current === TAX_IDS_CHANGE_REFUSED || current === TAX_IDS_INVALID ? null : current); // any other error stays
      return true;
    },
    taxExempt: order.taxExempt === true,
    /** Staff-only exemption reason for the current sale, or null when none is recorded. */
    taxExemptReason: order.taxExemptReason ?? null,
    /** Whether this store accepts or requires a reason, or null if it takes none. */
    taxExemptReasonMode: reasonMode ?? null,
    /** Whether this store's order.create can carry a reason with the sale's coupons. */
    taxExemptReasonSent: reasonMode !== undefined && (opts.capabilities?.orderCreate ?? 0) >= TAX_EXEMPT_REASON_ORDER_CREATE_VERSION
      && !order.coupons?.some(coupon => !coupon.carried && coupon.lines === undefined),
    /** True when the exempt sale still needs a reason for this store. */
    taxExemptReasonMissing: !settleOnly && order.taxExempt === true && reasonMode === 'required' && !order.taxExemptReason,
    taxExemptAvailable: opts.capabilities?.taxExempt === true && !reasonBlocked && !taxNow.current.taxContext.pricesIncludeTax && !order.storeOrder,
    setTaxExempt(on: boolean): boolean {
      if (locked()) return false;
      if (stageNow.current.kind === 'receipt') { setError(SALE_FINISHED); return false; }
      if (settleOnlyRefusal()) return false;
      const snapshot = builderNow.current.getSnapshot();
      if (on === (snapshot.taxExempt === true)) return true;
      if (on && (opts.capabilities?.taxExempt !== true || reasonBlocked || taxNow.current.taxContext.pricesIncludeTax || snapshot.storeOrder)) { setError(TAX_EXEMPT_UNAVAILABLE); return false; }
      if (on && snapshot.lineItems.some((line) => line.priceTaxModeConverted)) { setError(TAX_EXEMPT_CONVERTED_LINE); return false; }
      if (snapshot.payments.some(isInMotion)) { setError(PAYMENT_IN_MOTION); return false; }
      if (on && capturedMinor(snapshot.payments) > 0) { setError(TAX_EXEMPT_PAYMENT_TAKEN); return false; }
      if (snapshot.afterClose || carriedCoupon()) { setError(TAX_EXEMPT_LOCKED); return false; }
      if (on && snapshot.coupons?.length && opts.capabilities?.taxExemptCoupons !== true) { setError(TAX_EXEMPT_COUPONS); return false; }
      builderNow.current.setTaxExempt(on);
      removalEpoch.current++;
      setError((current) => current === TAX_EXEMPT_UNAVAILABLE || current === TAX_EXEMPT_PAYMENT_TAKEN || current === TAX_EXEMPT_LOCKED || current === TAX_EXEMPT_COUPONS || current === TAX_EXEMPT_CONVERTED_LINE
        || current === TAX_EXEMPT_REASON_REQUIRED || current === TAX_EXEMPT_REASON_NOT_SENDABLE
        || current === TAX_EXEMPT_REMOVED || current === TAX_EXEMPT_REASON_REMOVED ? null : current);
      return true;
    },
    /** Sets or clears the staff-only exemption reason; it changes no money and refuses once a payment is captured or in motion. */
    setTaxExemptReason(input: { text?: string; certificateId?: string } | null): boolean {
      if (locked()) return false;
      if (stageNow.current.kind === 'receipt') { setError(SALE_FINISHED); return false; }
      if (settleOnlyRefusal()) return false;
      const { payments, taxExempt } = builderNow.current.getSnapshot();
      if (capturedMinor(payments) !== 0 || payments.some(isInMotion)) {
        setError(TAX_EXEMPT_REASON_LOCKED);
        return false;
      }
      const normalized = normalizeTaxExemptReason(input);
      if (normalized === 'needs_text') { setError(TAX_EXEMPT_REASON_NEEDS_TEXT); return false; }
      if (normalized && !taxExempt) { setError(TAX_EXEMPT_REASON_NOT_EXEMPT); return false; }
      if (normalized && reasonMode === undefined) { setError(TAX_EXEMPT_REASON_UNAVAILABLE); return false; }
      builderNow.current.setTaxExemptReason(normalized);
      setError((current) => current === TAX_EXEMPT_REASON_LOCKED || current === TAX_EXEMPT_REASON_NEEDS_TEXT || current === TAX_EXEMPT_REASON_NOT_EXEMPT || current === TAX_EXEMPT_REASON_UNAVAILABLE
        || current === TAX_EXEMPT_REASON_REQUIRED || current === TAX_EXEMPT_REASON_NOT_SENDABLE || current === TAX_EXEMPT_REASON_REMOVED ? null : current);
      return true;
    },
    /**
     * Sets one custom field on this sale (ADR-092 4 and 6d). It replaces the value when the key is there, and removes the
     * field when `value` is null. It refuses once the sale has left the cart, and it refuses an invalid key. The value is
     * cut to its bound when the order is frozen, as the note is.
     */
    setMeta(key: string, value: string | null): boolean {
      if (locked() || settleOnlyRefusal()) return false;
      const { meta = [], payments } = builderNow.current.getSnapshot();
      if (stageNow.current.kind !== 'cart' || capturedMinor(payments) !== 0 || payments.some(isInMotion)) {
        setError(META_CHANGE_REFUSED);
        return false;
      }
      const name = key.trim();
      const known = meta.some((m) => m.key === name);
      if (!name || name.length > ORDER_META_KEY_MAX || name.startsWith('_') || (value !== null && !known && meta.length >= ORDER_META_MAX)) {
        setError(META_INVALID);
        return false;
      }
      const next = value === null ? meta.filter((m) => m.key !== name)
        : known ? meta.map((m) => m.key === name ? { key: name, value } : m) : [...meta, { key: name, value }];
      builderNow.current.setMeta(next);
      setError((current) => current === META_CHANGE_REFUSED || current === META_INVALID ? null : current); // any other error stays
      return true;
    },
    /**
     * Pins `options.session` for this tender when given, else the rendered `session` option. Pass the
     * session `useRegisterSession`'s `requireSaleSession()` returned: the rendered one can lag a session
     * opened just before (#170 race). A repeat call mid-tender keeps the first pin.
     */
    startTender(method: 'cash' | 'external', options?: { session?: { id: string; sessions: RegisterSessionCollection } }) {
      if (moving.current > 0) return setError(SALE_SAVING);
      if (stageNow.current.kind === 'receipt') return setError(SALE_FINISHED); // never re-tender a finished sale
      if (settleOnlyNow.current) return begin(method, options); // no new payment, so nothing that judges one
      if (enteredNow.current) return void settleOnlyRefusal();
      const taxIdsRefused = taxIdsRefusal();
      if (taxIdsRefused) return setError(taxIdsRefused);
      const reasonRefused = taxExemptReasonRefusal();
      if (reasonRefused) return setError(reasonRefused);
      const exemptRefused = taxExemptUnavailableRefusal();
      if (exemptRefused) return setError(exemptRefused);
      const addressRefused = zoneRefusal();
      if (addressRefused) return setError(addressRefused);
      if (!opts.tenderGate || newMoneyStoppedInMotion()) return begin(method, options);
      const returnRefused = returnRefusal();
      if (returnRefused) return setError(returnRefused);
      if (locked()) return;
      const current = builderNow.current.getSnapshot();
      if (!current.lineItems.length) return;
      if (couponsUnpriced()) return setError(carryRefusalMessage() ?? COUPONS_REPRICING);
      if (tenderGatePending.current) return;
      const b = builderNow.current, at = generation.current;
      tenderGatePending.current = true;
      void Promise.resolve().then(() => opts.tenderGate!({ method })).catch(() => TENDER_GATE_FAILED).then((refusal) => {
        tenderGatePending.current = false;
        if (generation.current !== at) return;
        if (builderNow.current !== b) return setError(TENDER_SALE_CHANGED); // 5.2 backlog F5: a re-tax the gate did not judge
        const exemptRefused = taxExemptUnavailableRefusal(); // the capability can drop while the gate runs
        if (exemptRefused) return setError(exemptRefused);
        const addressRefused = zoneRefusal();
        if (addressRefused) return setError(addressRefused);
        if (refusal !== null) setError(refusal);
        else begin(method, options, true);
      });
    },
    setTender,
    settleEnteredPayment(taken: boolean): string | null {
      const note = enteredNow.current;
      if (!note) return null;
      if (locked()) return SALE_SAVING;
      if (!taken || (successors.length && !unmatchedEntry(builderNow.current.getSnapshot(), note, successors))) {
        markEntered(); setError(null); return null;
      }
      if (settleOnlyNow.current) return settleOnlyRefusal();
      if (couponsUnpriced()) {
        const refusal = carryRefusalMessage() ?? COUPONS_REPRICING;
        setError(refusal); return refusal;
      }
      const returnRefused = returnRefusal();
      if (returnRefused) { setError(returnRefused); return returnRefused; }
      const { method, methodId, amountMinor, reference } = note;
      const snapshot = builderNow.current.getSnapshot();
      if (method === 'external' && amountMinor > snapshot.balanceDueMinor - inMotionMinor(snapshot.payments)) {
        const refusal = enteredMoreThanDue(enteredAmount(note));
        setError(refusal); return refusal;
      }
      const rounding = method === 'cash' ? payBackDescriptor(result.paymentMethods, note)?.defaults.rounding : undefined;
      enteredNow.current = undefined;
      tenderRefusal = null;
      const tender = { id: note.paymentId, method, methodId, amountMinor, reference, rounding };
      enteredTender = tender;
      const id = result.addTender(tender);
      if (id === null) {
        enteredNow.current = note;
        return tenderRefusal;
      }
      setEntered(undefined);
      return null;
    },
    /** ADR-072: external is capped at the balance due; change comes only from cash. A cash leg records the amount applied, the amount handed over (`tenderedMinor`) and the change (`changeMinor`). A leg is captured unless a status says otherwise; a leg in motion is held against the external cap. Units are checked against the units legs hold (`heldUnitsByLine`), but a leg's amount is not tied to its units' money here; the pane enforces that (#1133). A cash part pick rounds its target less the live entries on a cashRounding store, and one that reaches the whole-settle due is taken as that settle (ADR-094 item 7). */
    addTender(input: { method: 'cash' | 'external'; methodId?: string; captureMode?: string; amountMinor: number; tenderedMinor?: number; reference?: string; units?: Readonly<Record<string, number>>; status?: 'pending' | 'authorized' | 'captured'; rounding?: PaymentRounding }): string | null {
      if (moving.current > 0) return refuseTender(SALE_SAVING);
      const { rounding, ...tender } = input;
      if (stageNow.current.kind === 'receipt') return refuseTender(SALE_FINISHED);
      if (settleOnlyRefusal(finishedElsewhere)) return null;
      if (finishedElsewhereNow.current !== null && input !== enteredTender) return refuseTender(busy() ? SALE_SAVING : SALE_FINISHED_ELSEWHERE_NOT_TAKEN);
      if (rounding && tender.method !== 'cash') return null;
      // ADR-094: a cash leg is rounded only against a store whose connector declares cashRounding; otherwise, BASE's leg.
      // A leg in motion means this cash leg does not settle the sale, so nothing rounds: BASE's row 500 leg, but the leg it records must still be a whole number of cash steps (refused with CASH_WAITS_FOR_PAYMENT otherwise).
      const rule = rounding && tender.tenderedMinor === undefined && opts.capabilities?.cashRounding === true
        && inMotionMinor(builderNow.current.getSnapshot().payments) === 0 ? rounding : null;
      // ADR-094 item 7 (carry): a cash part pick rounds its target less the sale's live entries, and carries amount less target.
      const pickRule = rounding && tender.method === 'cash' && opts.capabilities?.cashRounding === true
        && inMotionMinor(builderNow.current.getSnapshot().payments) === 0 ? rounding : null;
      if (locked() || !Number.isInteger(tender.amountMinor) || tender.amountMinor < 0 || (tender.amountMinor === 0 && !rule)) return null;
      if (builderNow.current.getSnapshot().afterClose) return refuseTender(AFTER_CLOSE_PAYMENTS_CHANGED);
      const taxIdsRefused = taxIdsRefusal();
      if (taxIdsRefused) return refuseTender(taxIdsRefused);
      const reasonRefused = taxExemptReasonRefusal();
      if (reasonRefused) return refuseTender(reasonRefused);
      const exemptRefused = taxExemptUnavailableRefusal();
      if (exemptRefused) return refuseTender(exemptRefused);
      const returnRefused = returnRefusal();
      if (returnRefused) return refuseTender(returnRefused);
      const carryRefused = carryRefusal();
      if (carryRefused) return refuseTender(carryRefused);
      const addressRefused = tenderZoneRefusal();
      if (addressRefused) return refuseTender(addressRefused);
      const gateRefused = gateRefusal();
      if (gateRefused) return refuseTender(gateRefused);
      if (tender.method === 'cash' && tender.status !== undefined && tender.status !== 'captured') return null;
      if (tender.units) {
        const { lineItems, payments } = builderNow.current.getSnapshot();
        if (holdsReturn()) return null; // no split by items with a returned line
        // unpaidUnitsByLine reads only id and quantity, so totalMinor can be 0.
        const unpaid = unpaidUnitsByLine(lineItems.map(({ id, quantity }) => ({ id, quantity, totalMinor: 0 })), heldUnitsByLine(payments));
        if (Object.entries(tender.units).some(([id, units]) => !id || !Number.isInteger(units) || units <= 0 || !Object.hasOwn(unpaid, id) || units > unpaid[id])) return null;
      }
      const pickMinor = pickRule && tender.tenderedMinor !== undefined ? roundedPickTarget(tender.amountMinor, pickRule, remainderEntriesMinor(builderNow.current.getSnapshot())) : tender.amountMinor;
      if (tender.tenderedMinor !== undefined && pickMinor === 0) return null;
      if (tender.tenderedMinor !== undefined && (tender.method !== 'cash' || !tender.units || !Object.keys(tender.units).length
        || !Number.isInteger(tender.tenderedMinor) || tender.tenderedMinor < pickMinor)) return null;
      if (tender.tenderedMinor !== undefined) {
        const snapshot = builderNow.current.getSnapshot();
        if (tender.amountMinor > snapshot.balanceDueMinor - inMotionMinor(snapshot.payments)) return null;
        // ADR-094 item 7 (promotion): a carried pick that reaches the whole-settle due is that settle, keeping its units; entry due - balance.
        const due = snapshot.balanceDueMinor;
        if (pickRule && pickMinor === roundedRemainder(due, remainderEntriesMinor(snapshot), pickRule)) {
          if ((snapshot.cashRoundings ?? []).length >= CASH_PICK_ENTRIES_MAX + 1 && pickMinor !== due) return refuseTender(CASH_SETTLE_LIMIT);
          clearStaleError();
          return addOne({ ...tender, amountMinor: pickMinor, changeMinor: tender.tenderedMinor - pickMinor }, true, pickMinor !== due ? {
            minor: pickMinor - due, kind: 'settle', dependsOn: snapshot.payments.filter(countsTowardPaid).map(leg => leg.id), rule: pickRule,
          } : undefined);
        }
        if (pickMinor !== tender.amountMinor && (snapshot.cashRoundings ?? []).length >= CASH_PICK_ENTRIES_MAX) return refuseTender(CASH_PICK_LIMIT);
        if (rounding && opts.capabilities?.cashRounding === true && tender.method === 'cash' && inMotionMinor(snapshot.payments) > 0
          && nearestPayableCash(tender.amountMinor, rounding.incrementMinor) !== null) return refuseTender(CASH_WAITS_FOR_PAYMENT);
      }
      if (tender.method === 'external') {
        const snapshot = builderNow.current.getSnapshot();
        if (snapshot.payments.some(hasUnresolvedPartial)) return refuseTender(PARTIAL_UNRESOLVED);
        const due = snapshot.balanceDueMinor - inMotionMinor(snapshot.payments);
        if (due <= 0) return null;
        clearStaleError(); // before addOne, which sets its own message for a dropped reference
        return addOne({ ...tender, amountMinor: Math.min(tender.amountMinor, due) }, true);
      }
      if (tender.tenderedMinor === undefined) {
        const snapshot = builderNow.current.getSnapshot();
        const due = snapshot.balanceDueMinor - inMotionMinor(snapshot.payments);
        if (due <= 0) return refuseTender(NOTHING_DUE);
        const entries = remainderEntriesMinor(snapshot);
        const dueMinor = rule ? roundedRemainder(due, entries, rule) : due;
        if (rule && settlesAtRoundedDue({ amountMinor: Math.min(tender.amountMinor, due), tenderedMinor: tender.amountMinor, balanceMinor: due, dueMinor })) {
          const against = writeOffLeg(snapshot);
          const roundings = snapshot.cashRoundings ?? [];
          // The 16-entry cap: a settle that adds an entry (a rounded leg, or a write-off onto a leg with none) is refused at 16.
          if (roundings.length >= CASH_PICK_ENTRIES_MAX + 1 && (dueMinor > 0 ? dueMinor !== due
            : against !== undefined && !roundings.some((entry) => entry.paymentId === against.id))) return refuseTender(CASH_SETTLE_LIMIT);
          clearStaleError();
          const dependsOn = snapshot.payments.filter(countsTowardPaid).map(leg => leg.id);
          if (dueMinor > 0) {
            return addOne({ ...tender, amountMinor: dueMinor, tenderedMinor: tender.amountMinor, changeMinor: tender.amountMinor - dueMinor }, true, { minor: dueMinor - due, kind: 'settle', dependsOn, rule });
          }
          // A remainder that rounds to zero closes the sale: no leg, its entry goes on writeOffLeg (ADR-094 item 1, #1365).
          if (!against) return refuseTender(NOTHING_TO_ROUND_AGAINST);
          builderNow.current.addCashRounding({ paymentId: against.id, minor: -due, kind: 'writeOff', dependsOn, rule });
          return against.id;
        }
        if (tender.amountMinor === 0) return null; // only the zero-remainder settle takes nothing
        if (rule && nearestPayableCash(tender.amountMinor, rule.incrementMinor)) return refuseTender(CASH_NOT_PAYABLE);
        const amountMinor = Math.min(tender.amountMinor, due);
        if (rounding && tender.tenderedMinor === undefined && opts.capabilities?.cashRounding === true
          && inMotionMinor(snapshot.payments) > 0 && nearestPayableCash(amountMinor, rounding.incrementMinor) !== null) {
          return refuseTender(CASH_WAITS_FOR_PAYMENT);
        }
        clearStaleError();
        return addOne({ ...tender, amountMinor, tenderedMinor: tender.amountMinor, changeMinor: tender.amountMinor - amountMinor }, true);
      }
      clearStaleError();
      return addOne({ ...tender, amountMinor: pickMinor, changeMinor: tender.tenderedMinor - pickMinor }, true,
        pickMinor !== tender.amountMinor ? { minor: pickMinor - tender.amountMinor, kind: 'pick', dependsOn: [] } : undefined);
    },
    markPartialTender(paymentId: string, partial: NonNullable<Payment['partial']>): boolean {
      if (moving.current > 0) return false;
      return builderNow.current.setPaymentPartial(paymentId, partial);
    },
    tenderPartial(paymentId: string): NonNullable<Payment['partial']> | null {
      return builderNow.current.getSnapshot().payments.find((p) => p.id === paymentId)?.partial ?? null;
    },
    resolvePartialTender(paymentId: string, resolution: 'voided' | 'refunded'): boolean {
      if (stageNow.current.kind === 'receipt') { setError(SALE_FINISHED); return false; }
      if (locked()) return false;
      const payment = builderNow.current.getSnapshot().payments.find((p) => p.id === paymentId);
      if (payment && countedLeg(payment)) { setError(AFTER_CLOSE_PAYMENTS_CHANGED); return false; }
      const changed = builderNow.current.resolvePaymentPartial(paymentId, resolution, opts.cashierRef, new Date().toISOString());
      if (changed) clearStaleError();
      return changed;
    },
    /** #1662 S1b: the cashier's press on a leg the reader charged a different amount: a reader void (`driver.void`, in the sale's currency) or the refund the cashier confirmed. resolvePartialLeg on this sale; call it from a press, never an effect. */
    resolvePartialLeg(input: { action: 'void'; legId: string; driver: PaymentDriver } | { action: 'refunded'; legId: string }): Promise<ResolvePartialLegResult> {
      if (moving.current > 0) return Promise.resolve({ outcome: 'refused', reason: SALE_SAVING });
      return resolvePartialLegOf(input.action === 'void'
        ? { ...input, sale: result, currency: builderNow.current.getSnapshot().currency }
        : { ...input, sale: result });
    },
    /** collectTerminalLeg on this sale, in the sale's currency: records the pending leg, asks the reader, applies the outcome. Call it from a press, never an effect.
     * A sale another order finished is not paid twice: `refused` with the `finishedElsewhere` sentence as the error and no leg while that is set;
     * a leg `failed` with `finished_elsewhere` when the other order is found after the press, before the reader is asked, or with
     * `coupon_carry_stale` when the sale's carried coupon went stale in that time. */
    collectTerminalLeg(input: Omit<CollectTerminalLegInput, 'sale' | 'currency'>): Promise<TerminalLegResult> {
      if (finishedElsewhere !== null) {
        setError(finishedElsewhere);
        return Promise.resolve({ legId: null, amountMinor: null, outcome: 'refused', failureReason: null, collect: null, chargedMinor: null });
      }
      collecting.current++;
      const { id: orderId, currency } = builderNow.current.getSnapshot();
      return collectTerminalLegOf({ ...input, sale: { ...result, beforeCollect, collectRefusal: collectRefusal(),
        noteTenderTaken: id => result.noteTenderTaken(id, orderId) }, currency }).then(reply => {
          const { legId, outcome } = reply;
          if (unmounted.current && input.method.capture.mode === 'server' && legId && (outcome === 'captured' || outcome === 'authorized' || (outcome === 'unrecorded' && result.tenderPartial(legId)))) result.noteTenderTaken(legId, orderId);
          return reply;
        }).finally(() => { collecting.current--; });
    },
    /** Check payment and restore lookup read the held leg with the driver and apply the answer only while that restored leg is still held. */
    async settleTerminalLeg(input: Omit<SettleTerminalLegInput, 'sale' | 'currency' | 'leg'> & { legId: string }): Promise<TerminalLegResult> {
      const { legId, ...rest } = input;
      const snapshot = builderNow.current.getSnapshot(), { id: orderId, currency } = snapshot;
      const leg = snapshot.payments.find(payment => payment.id === legId);
      if (moving.current > 0) {
        setError(SALE_SAVING);
        return { legId, amountMinor: leg?.amountMinor ?? null, outcome: 'held', failureReason: 'saving', collect: null, chargedMinor: null };
      }
      if (!leg) return { legId, amountMinor: null, outcome: 'refused', failureReason: 'not_held', collect: null, chargedMinor: null };
      const legs = restartLegsOf(snapshot.payments, restart.current, canLookUp);
      const unknown = legs.unknown.includes(legId) && !!opts.restartLookup && rest.driver.capabilities.lookup === true;
      const { driver, transport } = rest, { amountMinor } = leg;
      const base: TerminalLegResult = { legId, amountMinor, outcome: 'held', failureReason: null, collect: null, chargedMinor: null };
      let collect, failure: unknown;
      settling.current.set(legId, (settling.current.get(legId) ?? 0) + 1);
      try {
        if (!unknown && !legs.recheck.includes(legId)) {
          // A different sale can have a leg of the same id.
          const here = () => builderNow.current.getSnapshot().id === orderId && stageNow.current.kind !== 'receipt';
          const reply = await settleTerminalLegOf({ ...rest, leg, currency, sale: { ...result,
            setTenderIntent: (id, intent) => here() && result.setTenderIntent(id, intent),
            setTenderStatus: (id, status) => here() && result.setTenderStatus(id, status),
            markPartialTender: (id, partial) => here() && result.markPartialTender(id, partial),
            barTenderCapture: id => here() && result.barTenderCapture(id), voidTender: id => here() && result.voidTender(id),
            noteTenderTaken: id => result.noteTenderTaken(id, orderId),
          } });
          if (unmounted.current && (reply.outcome === 'captured' || reply.outcome === 'authorized' || (reply.outcome === 'unrecorded' && result.tenderPartial(legId)))) result.noteTenderTaken(legId, orderId);
          return reply;
        }
        if (typeof driver.settle !== 'function') return { ...base, failureReason: 'settle_unsupported' };
        try {
          collect = await driver.settle({ legId, providerRefs: { paymentIntentId: leg.paymentIntentId }, amountMinor, currency, transport });
        } catch (error) {
          if (!opts.restartLookup) return { ...base, failureReason: error instanceof PaymentStateUnknownError ? PAYMENT_STATE_UNKNOWN : error instanceof Error ? error.message : String(error) };
          if (!unknown && !(error instanceof PaymentStateUnknownError)) return { ...base, failureReason: error instanceof Error ? error.message : String(error) };
          failure = error;
        }
      } finally {
        const remaining = settling.current.get(legId)! - 1;
        if (remaining) settling.current.set(legId, remaining);
        else settling.current.delete(legId);
      }
      const current = builderNow.current.getSnapshot();
      const taking = collect?.outcome === 'captured' || collect?.outcome === 'authorized';
      if (current.id !== orderId || !restartLegsOf(current.payments, restart.current, canLookUp)[unknown ? 'unknown' : 'recheck'].includes(legId)) {
        if (taking || (failure instanceof PaymentStateUnknownError && failure.providerTaken)) result.noteTenderTaken(legId, orderId);
        return { ...base, outcome: 'refused', failureReason: 'not_held' };
      }
      if (unknown && failure instanceof PaymentStateUnknownError && failure.providerTaken) result.noteTenderTaken(legId);
      if (moving.current > 0) {
        if (unknown && taking) result.noteTenderTaken(legId);
        setError(SALE_SAVING); return { ...base, collect: collect ?? null, failureReason: 'saving' };
      }
      const held = current.payments.find(payment => payment.id === legId)!;
      if (!collect) {
        if (!(failure instanceof PaymentStateUnknownError)) return { ...base, failureReason: failure instanceof Error ? failure.message : String(failure) };
        if (failure.paymentIntentId && !held.paymentIntentId) builderNow.current.setPaymentIntent(legId, failure.paymentIntentId);
        if (unknown && failure.captureBarred) builderNow.current.barPaymentCapture(legId);
        if (failure.notFound && !failure.paymentIntentId && !held.paymentIntentId) {
          notFound.current.add(legId); bumpRestart(count => count + 1);
          return { ...base, failureReason: 'not_found' };
        }
        if (unknown && !held.paymentIntentId && failure.paymentIntentId) {
          restart.current = { ...restart.current, unknown: restart.current.unknown.filter(id => id !== legId) };
          bumpRestart(count => count + 1);
        }
        return { ...base, failureReason: PAYMENT_STATE_UNKNOWN };
      }
      const intent = collect.providerRefs?.paymentIntentId;
      if ((unknown || taking) && !held.paymentIntentId && typeof intent === 'string' && intent) try { builderNow.current.setPaymentIntent(legId, intent); }
      catch (error) { if (taking) result.noteTenderTaken(legId); throw error; }
      if (taking) {
        const server = opts.restartLookup ? collect.amountMinor : undefined;
        if (typeof server === 'number' && (!Number.isSafeInteger(server) || server <= 0)) {
          if (unknown) result.noteTenderTaken(legId);
          return { ...base, collect, failureReason: 'invalid_amount' };
        }
        const differs = typeof server === 'number' && server !== leg.amountMinor;
        if ((unknown || differs) && registerClosing()) {
          if (unknown) result.noteTenderTaken(legId);
          setError(REGISTER_CLOSING); return { ...base, collect, failureReason: 'register_closing' };
        }
        if (differs) {
          try {
            recordRegisterFact({ kind: 'restart-leg-amount-changed', orderId, legId, oldAmountMinor: leg.amountMinor, serverAmountMinor: server, currency,
              legSessionId: leg.sessionId, sessionId: opts.session?.id, registerId: opts.registerId, actor: { id: opts.cashierRef, name: '' } });
          } catch {
            if (unknown) result.noteTenderTaken(legId);
            setError(RESTART_AMOUNT_NOT_RECORDED); return { ...base, collect, outcome: 'unrecorded', failureReason: 'fact_unrecorded' };
          }
          try { builderNow.current.setServerPaymentAmount(legId, server); } catch (error) { result.noteTenderTaken(legId); throw error; }
          if (!tillAmountOf.current.has(legId)) tillAmountOf.current.set(legId, leg.amountMinor);
        }
        if (unknown) {
          try { builderNow.current.setPaymentStatus(legId, 'captured', new Date().toISOString(), legSessionId(), opts.registerId); } catch (error) { result.noteTenderTaken(legId); throw error; }
          clearStaleError();
        } else restart.current = { ...restart.current, recheck: restart.current.recheck.filter(id => id !== legId) };
        bumpRestart(count => count + 1);
        if (unmounted.current) result.noteTenderTaken(legId, orderId);
        else if (opts.drafts && opts.autosave !== false && stageNow.current.kind !== 'receipt') void queueLiveDraft(opts.drafts);
        return { ...base, outcome: 'captured', collect };
      }
      if (collect.outcome === 'declined' || collect.outcome === 'cancelled') {
        if (registerClosing()) { setError(REGISTER_CLOSING); return { ...base, collect, failureReason: 'register_closing' }; }
        if (unknown && collect.outcome === 'declined') {
          builderNow.current.setPaymentStatus(legId, 'failed');
          return { ...base, collect, outcome: 'failed', failureReason: collect.failureReason ?? null };
        }
        if (!unknown && leg.sessionId !== undefined && leg.sessionId !== opts.session?.id) {
          try {
            recordRegisterFact({ kind: 'restart-leg-reversed-after-close', orderId, legId, amountMinor, currency, legSessionId: leg.sessionId,
              sessionId: opts.session?.id, registerId: opts.registerId, actor: { id: opts.cashierRef, name: '' } });
          } catch { setError(RESTART_REVERSAL_NOT_RECORDED); return { ...base, collect, outcome: 'unrecorded', failureReason: 'fact_unrecorded' }; }
        }
        builderNow.current.setPaymentStatus(legId, 'voided');
        if (!unknown) clearStaleError();
        return { ...base, collect, outcome: 'voided' };
      }
      return { ...base, collect };
    },
    setTenderStatus(paymentId: string, status: 'authorized' | 'captured' | 'failed'): boolean {
      if (stageNow.current.kind === 'receipt') { setError(SALE_FINISHED); return false; }
      if (locked()) return false;
      const payment = builderNow.current.getSnapshot().payments.find((p) => p.id === paymentId);
      if (payment && countedLeg(payment)) { setError(AFTER_CLOSE_PAYMENTS_CHANGED); return false; }
      if (payment && hasUnresolvedPartial(payment)) { setError(PARTIAL_UNRESOLVED); return false; }
      // S3: a capture stamps the capturing tender's session on a leg that has none yet.
      const changed = status === 'captured'
        ? builderNow.current.setPaymentStatus(paymentId, status, new Date().toISOString(), legSessionId(), opts.registerId)
        : builderNow.current.setPaymentStatus(paymentId, status);
      // A failed leg no longer counts: a live-payment sentence becomes the one for the legs still live, and goes with none left. Any other error stays.
      if (changed && status === 'failed') {
        const refusal = liveLegRefusal();
        setError((current) => current === SALE_HAS_PAYMENT || current === REOPENED_SALE_HAS_PAYMENT ? refusal : current);
      }
      // A leg moved, so the due changed: a stale NOTHING_DUE goes (row 502).
      if (changed) setError((current) => current === NOTHING_DUE ? null : current);
      return changed;
    },
    /** Desk ruling A: records a server-capture leg's payment intent (OrderBuilder.setPaymentIntent). Sets no error; false on the receipt or while the sale is locked. */
    setTenderIntent(paymentId: string, paymentIntentId: string): boolean {
      if (stageNow.current.kind === 'receipt' || busy() || moving.current > 0) return false;
      return builderNow.current.setPaymentIntent(paymentId, paymentIntentId);
    },
    /** Desk ruling B: bars capture of a pending server leg (OrderBuilder.barPaymentCapture). Sets no error; false on the receipt or while the sale is locked. */
    barTenderCapture(paymentId: string): boolean {
      if (stageNow.current.kind === 'receipt' || busy() || moving.current > 0) return false;
      return builderNow.current.barPaymentCapture(paymentId);
    },
    noteTenderTaken(paymentId: string, orderId = builderNow.current.getSnapshot().id): boolean {
      const here = builderNow.current.getSnapshot().id === orderId, drafts = opts.drafts;
      if (here && stageNow.current.kind === 'receipt') return false;
      if (here && !unmounted.current) {
        const marked = builderNow.current.noteProviderTaken(paymentId);
        if (marked) lateTaken.add(lateTakenKey(orderId, paymentId));
        return marked;
      }
      lateTaken.add(lateTakenKey(orderId, paymentId));
      if (drafts) void queueAutosave(orderId, legSessionId(), () => markDraftTaken(drafts, orderId, paymentId));
      if (here) builderNow.current.noteProviderTaken(paymentId);
      return true;
    },
    /** ADR-094 item 8: the read-only parts used to check a void. */
    cashRoundingParts() {
      return Object.freeze(builderNow.current.getCashRoundingParts().map(({ paymentId, kind, minor }) => Object.freeze({ paymentId, kind, minor })));
    },
    /** #1495: why voidTender would refuse this payment now, read from the live sale; undefined when it would void. voidTender runs this same check. Changes nothing and sets no error. */
    voidRefusal(paymentId: string): VoidRefusal | undefined { return voidRefusalOf(paymentId); },
    /** Which Release the leg takes now (#2466); null: none. */
    restartRelease(paymentId: string): 'lookup_first' | 'no_charge_found' | 'store_cannot_find' | 'server_amount_differs' | null { return releaseKindOf(paymentId) ?? null; },
    /** The till's amount and the store's for a leg whose amount the store changed after a restart (#2466 d2b). In memory only: null after a park, a resume or a new sale. */
    restartAmountChange(paymentId: string): { tillMinor: number; serverMinor: number } | null {
      const tillMinor = tillAmountOf.current.get(paymentId);
      if (tillMinor === undefined) return null;
      const leg = builderNow.current.getSnapshot().payments.find(payment => payment.id === paymentId);
      return leg && legStatus(leg) !== 'voided' && leg.amountMinor !== tillMinor ? { tillMinor, serverMinor: leg.amountMinor } : null;
    },
    /** The leg stays in order.payments as voided and counts nothing; removeTender removes only a leg that took no money. Refused on the receipt. */
    voidTender(paymentId: string): boolean {
      const refusal = voidRefusalOf(paymentId);
      if (refusal) {
        showVoidRefusal(refusal);
        return false;
      }
      if (isReopenedHold(builderNow.current.getSnapshot().payments.find((leg) => leg.id === paymentId))) return false;
      return markVoided(paymentId);
    },
    isEarlierCash(paymentId: string): boolean {
      return builderNow.current.getSnapshot().payments.some(leg => leg.id === paymentId && earlierCashLeg(leg));
    },
    voidEarlierCash(paymentId: string): Promise<boolean> {
      if (returningCash.current?.paymentId === paymentId) return returningCash.current.answer;
      if (voidRefusalOf(paymentId) !== 'earlier_session') return Promise.resolve(result.voidTender(paymentId));
      const { earlierCash } = autosaveNow.current.opts;
      if (!earlierCash) { setError(settleOnlyNow.current ? EARLIER_CASH_SETTLE_ONLY : EARLIER_CASH_NOT_SET_UP); return Promise.resolve(false); }
      const builder = builderNow.current;
      const here = () => builder === builderNow.current && !unmounted.current;
      startMove();
      const answer = (async () => {
        const order = builder.getSnapshot(), leg = order.payments.find(p => p.id === paymentId)!;
        const amountMinor = cashToReturnMinor(order, leg);
        const outcome = amountMinor === 0 ? 'same_session' : await earlierCash.returnEarlierCash({
          saleId: order.id, paymentId, takenIn: leg.sessionId, noSessionRegisterId: leg.noSessionRegisterId, takenAt: leg.takenAt, amountMinor, reason: `Cash given back, sale ${order.id}`.slice(0, 500),
        });
        if (outcome === 'sale_finished') {
          finishedCopies.add(order.id);
          const { drafts } = opts;
          if (drafts) await queueAutosave(order.id, legSessionId(), () => markDraftFinished(drafts, order.id));
        }
        if (!here()) return false;
        if (outcome === 'recorded' || outcome === 'same_session' || outcome === 'nothing_to_record') return markVoided(paymentId);
        setError(outcome === 'still_open' ? EARLIER_CASH_STILL_OPEN
          : outcome === 'other_register' ? EARLIER_CASH_OTHER_REGISTER
          : outcome === 'unproven' ? EARLIER_CASH_UNPROVEN
          : outcome === 'sale_finished' ? EARLIER_CASH_SALE_FINISHED
          : settleOnlyNow.current ? EARLIER_CASH_SETTLE_ONLY
          : outcome === 'unknown_session' ? EARLIER_CASH_UNKNOWN_SESSION : EARLIER_CASH_CLOSING);
        return false;
      })().catch(error => {
        if (here()) setError(error instanceof RegisterSessionRequiredError || error instanceof RegisterSessionClosedError ? EARLIER_CASH_NO_SESSION : EARLIER_CASH_NOT_RECORDED);
        return false;
      }).finally(() => { returningCash.current = null; endMove(); });
      returningCash.current = { paymentId, answer };
      return answer;
    },
    releaseUncheckableLeg(paymentId: string, input: {
      reason: string; approvedBy: string; approvedByName?: string; check: 'not_possible' | 'not_settled';
    }): string | null {
      if (!input.approvedBy?.trim()) throw new Error('Payment release needs approvedBy');
      if (moving.current > 0 || busy()) return SALE_SAVING;
      if (stageNow.current.kind === 'receipt') return SALE_FINISHED;
      const builder = builderNow.current, snapshot = builder.getSnapshot(), leg = snapshot.payments.find(p => p.id === paymentId);
      const kept = leg?.status === 'pending' && lateTaken.has(lateTakenKey(snapshot.id, paymentId));
      if (kept) builder.noteProviderTaken(paymentId);
      if (!leg || (leg.status !== 'pending' && leg.status !== 'authorized') || leg.captureMode !== 'server'
        || (leg.status === 'pending' && !leg.paymentIntentId?.trim()) || leg.locked || leg.reopened || countedLeg(leg)
        || leg.providerTaken || kept || hasUnresolvedPartial(leg) || releaseKindOf(paymentId) !== undefined
        || collecting.current > 0 || settling.current.has(paymentId)) return PAYMENT_NOT_RELEASABLE;
      const reason = input.reason.trim().slice(0, 500).replace(/[\uD800-\uDBFF]$/, '');
      if (!reason) return RELEASE_NEEDS_REASON;
      if (registerClosing()) return REGISTER_CLOSING;
      const approvedBy = input.approvedBy.slice(0, 255).replace(/[\uD800-\uDBFF]$/, '');
      const approvedByName = input.approvedByName?.slice(0, 255).replace(/[\uD800-\uDBFF]$/, '');
      const release: NonNullable<Payment['release']> = { reason, approvedBy, ...(approvedByName !== undefined && { approvedByName }),
        at: new Date().toISOString(), status: leg.status };
      try {
        recordRegisterFact({ kind: 'payment-released', orderId: snapshot.id, legId: leg.id, amountMinor: leg.amountMinor,
          currency: snapshot.currency, legStatus: leg.status, check: input.check, reason, legSessionId: leg.sessionId,
          ...(leg.paymentIntentId?.trim() && { paymentIntentId: leg.paymentIntentId }), sessionId: opts.session?.id, registerId: opts.registerId,
          actor: { id: approvedBy, name: approvedByName ?? '' }, ...(opts.cashierRef && { cashierRef: opts.cashierRef }) });
      } catch { return PAYMENT_RELEASE_NOT_RECORDED; }
      if (!builder.releasePayment(paymentId, release)) return PAYMENT_NOT_RELEASABLE;
      droppedReferences.current.delete(paymentId);
      clearStaleError();
      return null;
    },
    /** Release an unchecked card with no charge or an over-captured card refunded at the provider, recording the fact before voiding the leg. */
    releaseUncheckedLeg(paymentId: string, confirm: { noChargeFound: true } | { storeCannotFind: true } | { serverAmountDiffers: true }): boolean {
      if (moving.current > 0) { setError(SALE_SAVING); return false; }
      const refusal = voidRefusalOf(paymentId);
      if (refusal === 'restart_lookup_first') { showVoidRefusal(refusal); return false; }
      if (!confirm || typeof confirm !== 'object') return false;
      const kind = releaseKindOf(paymentId);
      const captured = 'serverAmountDiffers' in confirm && confirm.serverAmountDiffers === true;
      if (captured) {
        if (kind !== 'server_amount_differs') return false;
      } else {
        if (!(kind === 'no_charge_found' && 'noChargeFound' in confirm && confirm.noChargeFound === true) &&
          !(kind === 'store_cannot_find' && 'storeCannotFind' in confirm && confirm.storeCannotFind === true)) return false;
        if (refusal !== 'restart_unchecked') {
          if (refusal) showVoidRefusal(refusal);
          return false;
        }
      }
      if (registerClosing()) { setError(REGISTER_CLOSING); return false; }
      const snapshot = builderNow.current.getSnapshot(), leg = snapshot.payments.find(payment => payment.id === paymentId)!;
      try {
        recordRegisterFact({ kind: 'restart-leg-released', orderId: snapshot.id, legId: leg.id, amountMinor: leg.amountMinor,
          ...(kind === 'store_cannot_find' && { legStatus: 'captured' }),
          ...(captured && { legStatus: 'captured', serverAmountMinor: leg.amountMinor, paymentIntentId: leg.paymentIntentId,
            ...(tillAmountOf.current.has(leg.id) && { tillAmountMinor: tillAmountOf.current.get(leg.id) }) }),
          currency: snapshot.currency, legSessionId: leg.sessionId, sessionId: opts.session?.id, registerId: opts.registerId,
          actor: { id: opts.cashierRef, name: '' } });
      } catch { setError(RESTART_RELEASE_NOT_RECORDED); return false; }
      builderNow.current.setPaymentStatus(paymentId, 'voided');
      droppedReferences.current.delete(paymentId);
      if (captured) tillAmountOf.current.delete(paymentId);
      if (kind === 'store_cannot_find') notFound.current.delete(paymentId);
      clearStaleError();
      return true;
    },
    async cancelReopenedHold({ legId, driver }: { legId: string; driver: PaymentDriver }): Promise<CancelReopenedHoldResult> {
      const refusal = voidRefusalOf(legId);
      if (refusal) {
        showVoidRefusal(refusal);
        return { outcome: 'refused', error: refusal === 'saving' ? SALE_SAVING : refusal };
      }
      const builder = builderNow.current, { id, currency, payments } = builder.getSnapshot(), leg = payments.find((payment) => payment.id === legId);
      if (!isReopenedHold(leg)) return { outcome: 'refused', error: 'leg_locked' };
      const refuse = (error: string) => { setError(error); return { outcome: 'refused' as const, error }; };
      if (moving.current > 0) return refuse(SALE_SAVING);
      if (registerClosing()) return refuse(REGISTER_CLOSING);
      if (typeof driver.void !== 'function') return { outcome: 'refused', error: 'void_unsupported' };
      const { paymentIntentId } = leg, { orders, session } = opts;
      setSaving(true);
      const save = async (): Promise<CancelReopenedHoldResult> => {
        if (!orders || (!session && builder.getSnapshot().reopenedFor === 'unknown_variant')) return refuse(HOLD_CANCEL_NOT_SAVED);
        const finished = await finishedHoldCopy(orders, builder);
        if (finished !== undefined) return refuse(finished ?? HOLD_CANCEL_NOT_SAVED);
        const check = async (data: PosOrder) => {
          const stored = data.payments.find((payment) => payment.id === legId);
          if (data.syncStatus !== 'rejected' || data.storeOrderId !== undefined || stored?.captureMode !== 'server'
            || stored.paymentIntentId !== paymentIntentId || !(stored.amountMinor > 0 || (stored.holdCancelledMinor ?? 0) > 0)) return HOLD_CANCEL_NOT_SAVED;
          const openId = await openSessionId();
          if (!sessionAllows(payBackSessionOf(stored, data, openId), openId)) return REOPEN_SESSION_CLOSED;
          return stored;
        };
        const [original] = await readFresh(orders, { selector: { id } }), doc = await orders.findOne(id).exec();
        if (!original || !doc) return refuse(HOLD_CANCEL_NOT_SAVED);
        const first = await check(original);
        if (typeof first === 'string') return refuse(first);
        unknownVoids.current.delete(legId);
        takenHolds.current.delete(legId);
        builder.barPaymentCapture(legId);
        try {
          const result = await driver.void!({ legId, providerRefs: { paymentIntentId }, amountMinor: leg.amountMinor, currency });
          if (result?.ok !== true) {
            const reason = typeof result?.reason === 'string' ? result.reason : 'void_failed';
            if (result?.ok === false && reason === 'unknown_payment') unknownVoids.current.set(legId, paymentIntentId);
            if (reason === 'already_captured' || reason === 'payment_recorded') {
              builder.liftPaymentCaptureBar(legId); // #1905: the customer paid; the hold is taken money
              takenHolds.current.add(legId);
            }
            return { outcome: 'provider', reason };
          }
        } catch (error) { return { outcome: 'provider', reason: error instanceof Error && error.message || 'void_failed' }; }
        await doc.incrementalModify(async (data) => {
          const stored = await check(data);
          if (typeof stored === 'string') throw new Error(HOLD_CANCEL_NOT_SAVED);
          if (!stored.holdCancelledMinor) {
            stored.holdCancelledMinor = stored.amountMinor;
            stored.holdEndReason = 'cancelled';
            stored.amountMinor = 0;
            if (data.payments.every((payment) => payment.amountMinor === 0)) data.attentionHandledFor = data.commandId;
            data.updatedAt = new Date().toISOString();
          }
          return data;
        });
        builder.setPaymentStatus(legId, 'voided');
        clearStaleError();
        return { outcome: 'cancelled' };
      };
      const attempt = save().catch(() => refuse(HOLD_CANCEL_NOT_SAVED));
      inFlight.current = attempt.then(() => undefined);
      try { return await attempt; } finally { inFlight.current = null; setSaving(false); }
    },
    /** #1980: release a reopened hold locally only after the provider could not find this intent. */
    async releaseReopenedHold({ legId }: { legId: string }): Promise<CancelReopenedHoldResult> {
      const refusal = voidRefusalOf(legId);
      if (refusal) {
        showVoidRefusal(refusal);
        return { outcome: 'refused', error: refusal === 'saving' ? SALE_SAVING : refusal };
      }
      const builder = builderNow.current, { id, payments } = builder.getSnapshot(), leg = payments.find((payment) => payment.id === legId);
      if (!isReopenedHold(leg)) return { outcome: 'refused', error: 'leg_locked' };
      const refuse = (error: string) => { setError(error); return { outcome: 'refused' as const, error }; };
      if (moving.current > 0) return refuse(SALE_SAVING);
      if (registerClosing()) return refuse(REGISTER_CLOSING);
      if (unknownVoids.current.get(legId) !== leg.paymentIntentId) return refuse(HOLD_RELEASE_UNCONFIRMED);
      const { paymentIntentId } = leg, { orders, session } = opts;
      setSaving(true);
      const save = async (): Promise<CancelReopenedHoldResult> => {
        if (!orders || (!session && builder.getSnapshot().reopenedFor === 'unknown_variant')) return refuse(HOLD_RELEASE_NOT_SAVED);
        const finished = await finishedHoldCopy(orders, builder);
        if (finished !== undefined) return refuse(finished ?? HOLD_RELEASE_NOT_SAVED);
        const check = async (data: PosOrder) => {
          const stored = data.payments.find((payment) => payment.id === legId);
          if (data.syncStatus !== 'rejected' || data.storeOrderId !== undefined || stored?.captureMode !== 'server'
            || stored.paymentIntentId !== paymentIntentId || !(stored.amountMinor > 0 || (stored.holdCancelledMinor ?? 0) > 0)) return HOLD_RELEASE_NOT_SAVED;
          const openId = await openSessionId();
          if (!sessionAllows(payBackSessionOf(stored, data, openId), openId)) return REOPEN_SESSION_CLOSED;
          return stored;
        };
        const [original] = await readFresh(orders, { selector: { id } }), doc = await orders.findOne(id).exec();
        if (!original || !doc) return refuse(HOLD_RELEASE_NOT_SAVED);
        const first = await check(original);
        if (typeof first === 'string') return refuse(first);
        builder.barPaymentCapture(legId);
        await doc.incrementalModify(async (data) => {
          const stored = await check(data);
          if (typeof stored === 'string') throw new Error(HOLD_RELEASE_NOT_SAVED);
          if (!stored.holdCancelledMinor) {
            stored.holdCancelledMinor = stored.amountMinor;
            stored.holdEndReason = 'released';
            stored.amountMinor = 0;
            if (data.payments.every((payment) => payment.amountMinor === 0)) data.attentionHandledFor = data.commandId;
            data.updatedAt = new Date().toISOString();
          }
          return data;
        });
        builder.setPaymentStatus(legId, 'voided');
        clearStaleError();
        unknownVoids.current.delete(legId);
        return { outcome: 'cancelled' };
      };
      const attempt = save().catch(() => refuse(HOLD_RELEASE_NOT_SAVED));
      inFlight.current = attempt.then(() => undefined);
      try { return await attempt; } finally { inFlight.current = null; setSaving(false); }
    },
    /** ADR-072: remove one tender and its dropped-reference warning. An id not among the payments changes nothing. Refused on the receipt. */
    removeTender(paymentId: string): void {
      if (moving.current > 0) return setError(SALE_SAVING);
      if (stageNow.current.kind === 'receipt') return setError(SALE_FINISHED);
      const payment = builderNow.current.getSnapshot().payments.find((p) => p.id === paymentId);
      if (payment && countedLeg(payment)) return setError(AFTER_CLOSE_PAYMENTS_CHANGED);
      if (payment?.locked) return;
      if (payment?.reopened || payment?.release) return;
      if (locked()) return;
      if (!payment) return;
      if (hasUnresolvedPartial(payment)) return setError(PARTIAL_UNRESOLVED);
      if (payment.partial) return setError(PAYMENT_TAKEN);
      if ((payment.captureMode ?? 'manual') !== 'manual' && isInMotion(payment)) return setError(CARD_PAYMENT_ON_READER);
      if (taken(payment)) return setError(PAYMENT_TAKEN);
      builderNow.current.removePayment(paymentId);
      droppedReferences.current.delete(paymentId);
      clearStaleError();
    },
    /** True when setTender keeps this payment; false for one it replaces and for an id not among the payments. Changes nothing. */
    tenderHeld(paymentId: string): boolean {
      const payment = builderNow.current.getSnapshot().payments.find((p) => p.id === paymentId);
      return !!payment && heldLeg(payment);
    },
    /** The leg's recorded amount, read live (not from the render's order); null when the sale has no such leg. addTender may record less than asked (an external leg is capped at what is due). */
    tenderAmount(paymentId: string): number | null {
      return builderNow.current.getSnapshot().payments.find((p) => p.id === paymentId)?.amountMinor ?? null;
    },
    cancelTender() {
      if (stageNow.current.kind === 'receipt') return setError(SALE_FINISHED);
      if (locked()) return;
      setTender(null);
      tenderSession.current = null;
      stageNow.current = { kind: 'cart' };
      setStage(stageNow.current);
      // #722: a customer set during tender is taxed for once the cart is back, unless money was taken.
      const current = builderNow.current.getSnapshot();
      retaxFor(current.customer, current.addresses, current.addressSource);
    },
    /**
     * Finalizes the tender, stamps the session (see `session`), hands the order to `onSaleCompleted`,
     * then shows the receipt. `saving` turns true and the sale locks (every change sets SALE_SAVING)
     * from this call's entry, not only once the order is built; a refused finalize unlocks it again,
     * with the refusal's error. Idempotent for one tender attempt (DECISIONS, ADR-052): once the order
     * is built, that order is the sale, kept as the pending completion, because `onSaleCompleted` may
     * already have stored it before failing. If `onSaleCompleted` throws, the error is set and the tender stays;
     * calling `complete()` again reuses the pending completion exactly (the same `id`, `commandId`
     * and `createdAt`, no new stamp and no second late-sale fact) and hands it to `onSaleCompleted`
     * again, so that must accept an order it already stored (as `useOrderOutbox.record` does). The
     * pending completion is cleared once `onSaleCompleted` resolves, or by `newSale()`. Every Retry checks orders
     * when supplied for the same sales as Complete and drops the completion if only other orders finished the sale.
     * A call while another is in flight returns that call's promise, and a call on the receipt does nothing. While
     * `cashierRef` or `registerId` is out of bounds (shown as `error`), a call does nothing either,
     * unless it's the Retry of a pending completion, which was built with the options as they were.
     * Refused with `SALE_SAVING` while a park, resume or switch is in flight or another till completes the same sale.
     * Refused with `REGISTER_CLOSING`, changing nothing, while a close for this register is in flight (#1275).
     * Except for store orders, Complete checks resumed sales, sales with reopened payments and known finished copies
     * before asking about a payment in motion, an entered payment or a settle-only sale (`answerInMotion`).
     */
    complete: () => {
      if (runningCompletions(builderNow.current.getSnapshot().id, inFlight).length) {
        setError(SALE_SAVING);
        return Promise.resolve();
      }
      const askOrders = mustAskOrders(builderNow.current.getSnapshot());
      const takeOnReadFailure = paymentAtComplete();
      return moving.current > 0 ? (setError(SALE_SAVING), Promise.resolve())
      : configError && !pending.current && !inFlight.current ? Promise.resolve()
      : registerClosing() ? (setError(REGISTER_CLOSING), Promise.resolve())
      : !busy() && stageNow.current.kind !== 'receipt' && askOrders && opts.orders === null ? (takeOnReadFailure?.(), setError(SALE_UNCHECKED), Promise.resolve())
      : opts.orders && !busy() && (asking.current?.builder === builderNow.current || finishedInMotion()
        || ((enteredNow.current || settleOnlyNow.current) && askOrders)) ? answerInMotion(opts.orders)
      : settleOnlyRefusal(finishedElsewhere) ? Promise.resolve()
      : once(async () => {
      attempts.current++;
      confirm(null);
      const retry = pending.current;
      if (retry) {
        if (retry.askOrders && opts.orders !== undefined) {
          if (!opts.orders) return setError(SALE_UNCHECKED);
          let rows: PosOrder[];
          try { rows = await successorsOf(opts.orders, retry.order.id); }
          catch { return setError(SALE_UNCHECKED); }
          if (rows.length && !rows.some(row => row.id === retry.posOrder.id)) {
            pending.current = null;
            return finishElsewhere(builderNow.current, rows);
          }
        }
        return deliver(retry);
      }
      setSaving(true);
      const { earlierCash } = autosaveNow.current.opts;
      if (earlierCash) {
        const legs = builderNow.current.getSnapshot().payments.filter(earlierCashLeg);
        if (legs.length) {
          try {
            const returned = await Promise.all(legs.map(leg => earlierCash.earlierCashReturned(leg.id).catch(error => {
              // With no register here, a sale paid with no session known still completes, as it always did.
              if (takenNoSession(leg) && error instanceof RegisterSessionRequiredError) return false;
              throw error;
            })));
            if (returned.some(Boolean)) {
              legs.filter((_, i) => returned[i]).reverse().forEach(leg => markVoided(leg.id));
              setSaving(false); setError(EARLIER_CASH_ALREADY_RETURNED); return;
            }
          } catch {
            takeOnReadFailure?.(); setSaving(false); setError(EARLIER_CASH_UNPROVEN); return;
          }
        }
      }
      const snapshot = builderNow.current.getSnapshot();
      if (snapshot.payments.some(isInMotion)) { setSaving(false); setError(PAYMENT_IN_MOTION); return; }
      const { recheck } = restartLegsOf(snapshot.payments, restart.current, canLookUp);
      if (recheck.length) {
        setSaving(false); setError(opts.restartLookup && snapshot.payments.some(leg => !leg.paymentIntentId && recheck.includes(leg.id)) ? RESTART_CHECK_PAYMENT : RESTART_PAYMENT_UNCHECKED); return;
      }
      const counted = { ...snapshot, payments: snapshot.payments.filter(countsTowardPaid) };
      if (counted.payments.some(leg => overCapturedLegOf(leg.id))) { setSaving(false); setError(SERVER_AMOUNT_OVER); return; }
      if (couponsUnpriced()) { setSaving(false); setError(carriedCoupon() ? finishedElsewhere ?? COUPON_CARRY_STALE : COUPONS_REPRICING); return; }
      const returnRefused = returnRefusal(); if (returnRefused) { setSaving(false); setError(returnRefused); return; }
      if (snapshot.payments.some(legacyServerLeg)) { setSaving(false); setError(SERVER_LEG_BEFORE_UPDATE); return; }
      if (snapshot.payments.some((leg) => leg.captureBarred === true && countsTowardPaid(leg))) { setSaving(false); setError(HOLD_CANCEL_UNFINISHED); return; }
      const addressRefused = tenderZoneRefusal(); if (addressRefused) { setSaving(false); setError(addressRefused); return; } // #1911: finalizing takes the pre-filled leg
      if (snapshot.reopenedFor === 'unknown_variant' && snapshot.lineItems.some((line) => line.unavailable)) {
        setSaving(false); setError(finishedElsewhere ?? { remove: REOPEN_LINE_UNAVAILABLE, discard: REOPEN_LINE_UNAVAILABLE_DISCARD, cancel_payment: REOPEN_LINE_UNAVAILABLE_CANCEL }[goneLineWayOut(snapshot) ?? 'remove']); return;
      }
      // #1899 review: refuse only while the cart still carries a reopened leg the original has paid back or released.
      let refused: { sessionId?: string; lateSessionId?: string } | undefined;
      if ((snapshot.reopenedFor === 'unknown_variant' || canBeFinishedElsewhere(snapshot)) && opts.orders) {
        let original;
        try { refused = original = (await opts.orders.findOne(snapshot.id).exec())?.toJSON(); }
        catch (error) { takeOnReadFailure?.(); setSaving(false); setError(`The sale could not be saved: ${(error as Error).message}`); return; }
        if (original && discardedWithPayBack(original) && snapshot.payments.some((leg) => leg.reopened && legStatus(leg) !== 'voided')) {
          // As discardAndPayBack's stale branch: a sale whose original was already paid back leaves by discard; one carrying new money only refuses.
          if (holdsOnlyReopenedMoney(snapshot)) await clearFinishedCopy();
          setSaving(false); setError(DISCARD_PAY_BACK_DONE); return;
        }
      }
      // #3215: before any pay-back refusal, whose way out would cancel or refund the payment the finished order holds.
      if (opts.orders && askOrders) {
        const builder = builderNow.current;
        let successors: PosOrder[];
        try { successors = await successorsOf(opts.orders, snapshot.id); }
        catch (error) { takeOnReadFailure?.(); setSaving(false); setError(`The sale could not be saved: ${(error as Error).message}`); return; }
        if (successors.length) return finishElsewhere(builder, successors);
      }
      if (finishedCopies.has(snapshot.id)) { setSaving(false); setError(EARLIER_CASH_SALE_FINISHED); return; }
      // Failed and voided legs stay on the screen's ledger but are never sent: only captured money is the sale's.
      // A leg with no takenAt yet (setTender's pre-filled one) was taken now; store, reopened and resumed pre-4.2 legs keep what they have.
      // Only this copy is stamped, never the builder, so a retry (pending.current) keeps this attempt's instant.
      const completedAt = new Date().toISOString(), sessionId = legSessionId();
      const current = { ...snapshot, payments: counted.payments
        .map((payment) => payment.takenAt === undefined && !payment.locked && !payment.reopened && !resumedTakenIds.current.includes(payment.id)
          ? { ...payment, takenAt: completedAt, ...takenWhere(payment, sessionId, opts.registerId) } : payment) };
      const releasedPayments = snapshot.payments.flatMap(({ id, amountMinor, paymentIntentId, methodId, release }) => {
        if (!release) return [];
        const { at, status, reason, approvedBy, approvedByName } = release;
        return [{ id, amountMinor, status, reason, approvedBy, releasedAt: at, ...(approvedByName !== undefined && { approvedByName }),
          ...(paymentIntentId?.trim() && { reference: paymentIntentId }), ...(sendable(methodId, 64) && { methodId }) }];
      });
      const localWarnings = current.payments.filter((payment) => droppedReferences.current.has(payment.id))
        .map((payment) => ({ code: 'payment_reference_dropped' as const, paymentId: payment.id }));
      let posOrder: PosOrder;
      const methods = opts.paymentMethods ?? defaultPaymentMethods(), payBack = payBackPlan(snapshot, methods);
      const goneVariant = snapshot.reopenedFor === 'unknown_variant';
      const session = tenderSession.current?.session ?? opts.session;
      // A reopened payment without a session gets one here: the session that must be open to pay it back, else the refused order's. Its cash is then paid back by that session, and is never ordinary change.
      const takenIn = goneVariant ? snapshot.payments : snapshot.payments.map((leg) => leg.reopened && leg.sessionId === undefined
        ? { ...leg, sessionId: payBackSessionOf(leg, refused ?? {}, session?.id) ?? refused?.lateSessionId } : leg);
      const owed = payBackPlan({ ...snapshot, payments: takenIn }, methods), owedMinor = owed?.owedMinor ?? 0;
      const owedText = formatMoney({ amount: owedMinor, currency: snapshot.currency }) ?? `${owedMinor} ${snapshot.currency}`;
      const sessionClosed = !goneVariant ? overpaidOtherSession(refused, owedText)
        : snapshot.payments.some((leg) => countsTowardPaid(leg) && leg.noSessionRegisterId !== undefined && leg.sessionId === undefined)
          ? REOPEN_PAYMENT_NO_SESSION : REOPEN_SESSION_CLOSED;
      // Only an unknown_variant sale needs a session on each payment: for another code one still without a session in `takenIn` is not checked.
      if (owed && ((goneVariant && !session) || takenIn.some((leg) => countsTowardPaid(leg)
        && (goneVariant || leg.sessionId !== undefined) && leg.sessionId !== session?.id))) {
        setSaving(false); setError(sessionClosed); return;
      }
      if (newPaymentFirst(snapshot, payBack, readerPaymentTaken())) { setSaving(false); setError(overpaidNewPayment(owedText)); return; }
      if (roundingRefused(snapshot, payBack)) { setSaving(false); setError(REOPEN_ROUNDING_CHANGED); return; }
      if (payBack && 'refusal' in payBack && !goneVariant) {
        const blocked = snapshot.payments.find((leg) => leg.id === payBack.paymentId);
        setSaving(false); setError(payBack.refusal === 'server_leg' ? (readerPaymentTaken() ? overpaidCaptured : overpaidOnReader)(owedText)
          : overpaidNotRefundable(owedText, blocked && payBackDescriptor(methods, blocked)?.title)); return;
      }
      // Nothing may await between the successor's answer (above, before the refusals) and finalizeOrder.
      try {
        posOrder = finalizeOrder(current, { registerId: opts.registerId, cashierRef: opts.cashierRef, capabilities: opts.capabilities,
          ...(opts.cashierCheckId !== undefined ? { cashierCheckId: opts.cashierCheckId } : {}),
          ...(opts.paymentMethods ? { paymentMethods: opts.paymentMethods } : {}),
          releasedPayments,
          ...(localWarnings.length ? { localWarnings } : {}),
          // #722: the address the sale's lines were taxed on, kept with their context (taxNow), never a newer function's.
          ...(taxNow.current.location && !taxNow.current.unknown ? { taxLocation: taxNow.current.location } : {}) });
      } catch (error) {
        setSaving(false);
        setError((error as Error).message);
        return;
      }
      // finalizeOrder keeps the order of the payments.
      if (!snapshot.storeOrder) for (const [i, { id }] of posOrder.payments.entries()) paymentMadeFrom.set(id, current.payments[i].id);
      // The tender's pinned session; opts.session only for a complete() with no startTender (setTender from the cart),
      // or when the tender pinned none but a session has rendered since (the backstop, warned: see startTender).
      if (tenderSession.current && !tenderSession.current.session && session) {
        try {
          saleLogger.warn('the tender started before its session rendered; pass the confirmed session to startTender',
            { orderId: posOrder.id, sessionId: session.id });
        } catch {
          // A failing sink must never lose the sale.
        }
      }
      // An after-close successor's sale is already in a closed session's closure: it joins no session (ADR-077).
      if (session && posOrder.countedInClosureOf === undefined) {
        try {
          posOrder = await stampSession(posOrder, session.id, session.sessions);
        } catch {
          if (owed) { setSaving(false); setError(sessionClosed); return; }
          // The money is taken: keep the sale, outside every closure (ADR-032, late sale).
          const { sessionId: _unstamped, ...unstamped } = posOrder;
          posOrder = { ...unstamped, lateSessionId: session.id };
          try {
            // useSale knows the cashier only by ref, so the actor carries no display name.
            recordRegisterFact({ kind: 'late-sale', orderId: posOrder.id, sessionId: session.id, registerId: opts.registerId,
              actor: { id: opts.cashierRef, name: '' } });
          } catch {
            // The logger calls the app's sinks unguarded; a failing sink must never lose the sale.
          }
        }
      }
      pending.current = { order: current, posOrder, askOrders };
      return deliver(pending.current);
      });
    },
    /**
     * Starts a new, empty sale. Refused with SALE_SAVING, changing nothing, while a save is still
     * building or stamping (nothing yet to ask `isStored` about), and while a pending completion
     * exists and isn't confirmed stored — the ways out are Retry (`complete()`) or Continue, once
     * `canContinue` (the Front desk, 2026-09-27; #149 review). So an app that doesn't pass `isStored`
     * gets Retry only after a failed save. A refusal while a save is still delivering its order asks
     * `isStored` afresh, so a hung save whose order is stored can still offer Continue. Past those, it
     * abandons a confirmed pending completion (never handed to `onSaleCompleted` again: it's stored; a
     * save still in flight carries on in the background, a throw logged at error) and starts the new
     * sale outright — from the receipt, or an idle cart, there's nothing pending to abandon. Abandoning
     * clears the screen, never the record (the Front desk, 2026-09-25). `newSale()` never deletes,
     * updates or requeues `pos_orders` itself. An unfinished sale that still holds a taken payment is refused
     * with SALE_PARTLY_PAID, changing nothing, as `closeSale` refuses it; the receipt and a confirmed stored
     * pending completion are unchanged.
     * An unfinished sale with an unlocked leg in motion refuses with SALE_CARD_IN_PROGRESS, changing nothing.
     * Both refusals say `finishedElsewhere` instead while it is set.
     * Refused with `SALE_SAVING` while a park, resume or switch is in flight.
     * Returns the refusal, the same sentence as `error`, with the sale unchanged; null when the sale was left.
     */
    newSale(): string | null {
      if (moving.current > 0) return showRefusal(SALE_SAVING);
      if (enteredNow.current) return showRefusal(busy() ? SALE_SAVING : finishedElsewhere ?? enteredSentence());
      if (stageNow.current.kind !== 'receipt' && !inFlight.current && !pending.current && builderNow.current.getSnapshot().payments.some((p) => !p.locked && isInMotion(p))) return showRefusal(finishedElsewhere ?? SALE_CARD_IN_PROGRESS);
      if (stageNow.current.kind !== 'receipt' && !inFlight.current && !pending.current && holdsTakenPayment()) return showRefusal(finishedElsewhere ?? SALE_PARTLY_PAID);
      return resetSale();
    },
    /**
     * S3: the live sale's legs its session counts now and no stored order counts yet, for `useRegisterSession`'s
     * `liveSale`: captured till legs stamped with a session, not reopened and not counted by an after-close sale's closure
     * (`sessionTakenLegs`, the rule a parked draft's legs follow). `[]` on the receipt.
     * `outsideSessionLegs` are its legs taken with no session known, for the closing report's list only; no figure reads them.
     * `cashRoundings` are the sale's cash rounding entries on those legs, copied, counted on the Z with them (#1281).
     * `saving` is true while a completion is in flight or pending, including after a failed save, and while a
     * `park()` or `resume()` is in flight.
     * On the receipt there is no `saleId`, so the live draft counts until the finished sale's stored order appears.
     */
    registerView(): { takenLegs: Payment[]; outsideSessionLegs: Payment[]; saving: boolean; cashRoundings: CashRounding[]; saleId?: string } {
      const snapshot = builderNow.current.getSnapshot();
      const takenLegs = stageNow.current.kind === 'receipt' ? [] : sessionTakenLegs(snapshot.payments, countedLeg);
      const taken = new Set(takenLegs.map((leg) => leg.id));
      return {
        ...(stageNow.current.kind === 'receipt' ? {} : { saleId: snapshot.id }),
        takenLegs,
        outsideSessionLegs: stageNow.current.kind === 'receipt' ? [] : outsideSessionLegs(snapshot.payments, countedLeg),
        saving: inFlight.current !== null || pending.current !== null || moving.current > 0,
        cashRoundings: (snapshot.cashRoundings ?? []).filter((entry) => taken.has(entry.paymentId)).map((entry) => ({ ...entry })),
      };
    },
    /**
     * Parks the cart in `drafts`; resolves to a refusal message, or null once parked.
     * Refused with `REGISTER_CLOSING` while a close for this register is in flight (#1275).
     * Refuses with 'Finish or cancel the payment before parking the sale' while a terminal collect on this sale is in flight (#2499).
     */
    async park(): Promise<string | null> {
      if (locked()) return SALE_SAVING;
      if (registerClosing()) return REGISTER_CLOSING;
      if (collecting.current > 0) return 'Finish or cancel the payment before parking the sale';
      startMove();
      try {
        if (!opts.drafts) throw new Error('useSale: park() needs the drafts option');
        if (stageNow.current.kind !== 'cart') return 'Finish or cancel the payment before parking the sale';
        const builder = builderNow.current;
        const snapshot = builder.getSnapshot();
        if (!snapshot.lineItems.length && !snapshot.fees?.length && !snapshot.shipping?.length) return 'There is nothing to park';
        const refused = await writeParked(opts.drafts, snapshot); if (refused) return refused;
        if (builderNow.current !== builder || builder.getSnapshot() !== snapshot) return 'The sale changed while it was being parked; park it again';
        resetSale();
        return null;
      } finally { endMove(); }
    },
    /**
     * Whether the live sale or a parked draft holds this store order; unreadable drafts do not count. `ignoreReceipt` is
     * for the order-edit lock (ADR-100 d9): on the receipt the live sale is already sent, so only parked drafts count.
     */
    async holdsStoreOrder(orderId: string, holdOpts?: { ignoreReceipt?: boolean }): Promise<boolean> {
      const live = !(holdOpts?.ignoreReceipt === true && stageNow.current.kind === 'receipt');
      if (live && builderNow.current.getSnapshot().storeOrder?.id === orderId) return true;
      const { drafts } = opts;
      if (!drafts) return false;
      return (await drafts.find().exec()).some((doc) => {
        const { data } = doc.toJSON();
        if (discardedRecord(data) || (isCartCopy(data) && isLeft(drafts, doc.id))) return false; // a left copy only waits for its removal
        try {
          const saved: Order = JSON.parse(data);
          return saved.storeOrder?.id === orderId;
        } catch { return false; }
      });
    },
    /** Loads a reopened store order (from reopenStoreOrder) into an empty sale, or returns why not; refused with SALE_PARTLY_PAID while the live sale holds a taken payment. */
    openStoreOrder(order: Order): string | null {
      if (locked()) return SALE_SAVING;
      if (!order.storeOrder) throw new Error('useSale: openStoreOrder() takes a reopened store order');
      const liveSnapshot = builderNow.current.getSnapshot();
      if (stageNow.current.kind !== 'cart' || liveSnapshot.lineItems.length || liveSnapshot.fees?.length || liveSnapshot.shipping?.length) return 'Park or clear the current sale first';
      if (holdsTakenPayment()) return SALE_PARTLY_PAID;
      if (order.currency.toUpperCase() !== settings.currency.toUpperCase()) return 'That order is in another currency';
      const restoredTax = contextFor(taxInput(order.customer && !customerRefusal(order.customer) ? order.customer : null, order.addresses));
      const builder = restoreOrderDraft(order, { currency: settings.currency, taxContext: restoredTax.taxContext, allowReturnLines });
      const snapshot = builder.getSnapshot();
      if (snapshot.totalMinor !== order.totalMinor || snapshot.taxMinor !== order.taxMinor) return STORE_ORDER_REBUILD_REFUSALS.totals;
      const { drafts } = opts, again = !!drafts && isLeft(drafts, snapshot.id);
      if (again) unmarkLeft(drafts, snapshot.id);
      resetSale(null, builder, restoredTax);
      // Left before, with its copy still stored: that copy is this till's again, to overwrite, to drop, or to mark at the next newSale().
      if (again) { liveDraftId.current = snapshot.id; liveDraftIn.current = drafts; }
      return null;
    },
    /**
     * Resumes a draft into an empty cart; resolves to a refusal message, or null once resumed; refused with SALE_PARTLY_PAID while the live sale holds a taken payment.
     * Refused with `PARKED_SALE_SAVING` while another till completes the same sale.
     * Refused with `SALE_SAVING` while a park, resume or switch is in flight.
     * Refused with `REGISTER_CLOSING` while a close for this register is in flight (#1275).
     */
    async resume(draftId: string, options?: { keepParkedPrices?: boolean }): Promise<string | null> {
      if (busy()) { setError(SALE_SAVING); return SALE_SAVING; }
      if (runningCompletions(draftId, inFlight).length) { setError(PARKED_SALE_SAVING); return PARKED_SALE_SAVING; }
      if (registerClosing()) return REGISTER_CLOSING;
      startMove();
      let lookUp: OrderBuilder | undefined;
      try {
        if (!opts.drafts) throw new Error('useSale: resume() needs the drafts option');
        const live = builderNow.current;
        const liveSnapshot = live.getSnapshot();
        if (stageNow.current.kind !== 'cart' || liveSnapshot.lineItems.length || liveSnapshot.fees?.length || liveSnapshot.shipping?.length) return 'Park or clear the current sale first';
        if (holdsTakenPayment()) return SALE_PARTLY_PAID;
        let doc = await opts.drafts.findOne(draftId).exec();
        if (!doc) return 'That parked sale is no longer there';
        if (discardedRecord(doc.toJSON().data)) return PARKED_SALE_DISCARDED;
        const data = doc.toJSON().data;
        const { drafts } = opts, taken = () => mountedLiveDraft(drafts, draftId, data);
        if (taken()) return 'That parked sale is no longer there';
        const note = enteredPaymentOf(data);
        const saved: Order & { restart?: RestartLegs; finishedCopy?: unknown; parkedBy?: string } = JSON.parse(data);
        if (saved.currency.toUpperCase() !== settings.currency.toUpperCase()) return 'That parked sale is in another currency';
        // Taxed for the customer the draft restores (a refused one isn't).
        const restoredTax = contextFor(taxInput(saved.customer && !customerRefusal(saved.customer) ? saved.customer : null, saved.addresses));
        const removed = saved.taxExempt && !mayStayExempt(restoredTax);
        const source = removed ? saved.exemptedFrom! : saved;
        const carriedDraft = !!source.coupons?.length && source.coupons.every((coupon) => coupon.carried);
        const { keepTaxRates, keepCoupons: keep } = draftKeeps(source);
        const inMotion = paymentInMotion(saved);
        /** Set once today's figures are not the parked ones; it logs why and gives the refusal, for a sale that cannot open settle only either. */
        let refuse: (() => string) | undefined;
        const refusal = (message: string, facts: Record<string, unknown>) => () => {
          saleLogger.error(message, { draftId, ...facts });
          return inMotion ? PARKED_PENDING_SETTINGS_CHANGED : draftNeedsDiscardApproval(data) ? PARKED_SALE_SETTINGS_CHANGED : PARKED_SALE_SETTINGS_CHANGED_DISCARD;
        };
        // Nobody can discard a payment in motion, so its sale opens at its own figures to settle it.
        const ownFigures = () => inMotion ? restoreSettleOnly(saved, settings.currency, restoredTax.taxContext) : null;
        let builder: OrderBuilder | null;
        try {
          builder = restoreOrderDraft(source, { currency: settings.currency, taxContext: restoredTax.taxContext, keepTaxRates, keepCoupons: keep, allowReturnLines });
        } catch (error) {
          if (!(error instanceof DisplayFiguresError)) throw error;
          refuse = refusal('a parked sale does not add up under the settings of today', { error: error.message });
          if (!inMotion) return refuse();
          builder = ownFigures();
        }
        let n = 0;
        // A draft that holds money keeps the prices it was paid against (u19, #3203), as does one kept for its coupons.
        // A reopened store order keeps the store's prices (ADR-090 decision 3, carryover item 22).
        if (builder && !refuse && opts.currentPrice && !note && !options?.keepParkedPrices && !carriedDraft && !keepTaxRates && !source.storeOrder) {
          for (const line of builder.getSnapshot().lineItems) {
            if (!line.variantId || line.typedPrice) continue; // a typed price stays (ADR-110)
            const price = opts.currentPrice(line.variantId);
            if (price !== undefined && Number.isInteger(price) && price >= 0 && price !== line.unitPriceMinor) {
              builder.setUnitPrice(line.id, price);
              n++;
            }
          }
        }
        const kept = new Map<string, unknown>(), messages: string[] = [];
        if (removed || saved.taxExemptDropped === true) messages.push(TAX_EXEMPT_REMOVED);
        if (builder && !refuse && !removed && saved.taxExempt && saved.taxExemptReason && reasonMode === undefined) {
          builder.setTaxExemptReason(null);
          messages.push(TAX_EXEMPT_REASON_REMOVED);
        }
        const codes = !carriedDraft && source.coupons?.length ? codesFor() : null;
        if (n > 0) messages.push(`Prices changed since this sale was parked: ${n} ${n === 1 ? 'line' : 'lines'} updated to today's price.`);
        if (builder && !refuse && !carriedDraft && source.coupons?.length) {
          const supported = codes !== null;
          if (supported) await codes.beforeResume?.(discountState(builder.getSnapshot(), new Map()));
          if (keep) for (const { code } of source.coupons) kept.set(code, KEPT);
          else for (const { code } of source.coupons) {
            let reason: string | null = supported ? null : COUPONS_UNSUPPORTED;
            if (supported) {
              const result = await codes.find(code, discountState(builder.getSnapshot(), kept));
              if ('refusal' in result) reason = result.refusal;
              else {
                const checked = codes.check(code, result.found, discountState(builder.getSnapshot(), kept));
                reason = checked === null ? null : asCouponRefusal(checked).refusal;
                if (reason === null) try { codes.apply(builder, discountState(builder.getSnapshot(), new Map([...kept, [code, result.found]]))); kept.set(code, result.found); }
                catch (error) { if (error instanceof Error) reason = error.message; else throw error; }
              }
            }
            if (reason !== null) messages.push(`Coupon ${code} was removed: ${reason}.`);
          }
        }
        const copy = builder?.getSnapshot() ?? saved;
        // With a payment on it that the finished order does not hold, the draft opens and the cashier is told: complete() refuses it, and that payment can be given back there.
        if (saved.finishedCopy === true) finishedCopies.add(copy.id);
        let successors: PosOrder[] = [];
        if (!copy.storeOrder || openRecord(data)) { // a store order's open copy can outlive the order that finished it (#3627)
          if (opts.orders === null) return PARKED_SALE_UNCHECKED;
          try { if (opts.orders) successors = await successorsOf(opts.orders, copy.id); }
          catch { return PARKED_SALE_UNCHECKED; }
        }
        if (unmounted.current) return RESUME_SCREEN_CLOSED;
        if (builderNow.current !== live || live.getSnapshot() !== liveSnapshot) {
          return 'The sale changed while it was being resumed; resume it again';
        }
        if (successors.length && !(note && unmatchedEntry(copy, note, successors)) && giveBackSentence(copy, successors) === null) { await doc.remove(); return SALE_FINISHED_ELSEWHERE; }
        if (copy.storeOrder && successors.length) { // complete() would not look for them again
          // A copy with any payment in motion can't be discarded, also when the finished order holds that payment or the till can't void it.
          return !copy.payments.some(isInMotion) && giveBackSentence(copy, successors) !== null ? SALE_FINISHED_ELSEWHERE_STORE_ORDER : PARKED_SALE_UNCHECKED;
        }
        if (builder && !refuse && paidDraftMoved(saved, builder.getSnapshot())) {
          const { totalMinor, taxMinor } = builder.getSnapshot();
          refuse = refusal('a parked sale that holds a payment has other figures under the settings of today',
            { parkedTotalMinor: saved.totalMinor, parkedTaxMinor: saved.taxMinor, totalMinor, taxMinor });
          builder = ownFigures();
        }
        if (!builder) return refuse!();
        const today = builder.getSnapshot();
        const sentence = successors.length ? giveBackSentence(today, successors) : null;
        if (refuse) messages.splice(0, messages.length, sentence ?? SALE_SETTLE_ONLY); // the rest is about today's figures
        else if (sentence) messages.push(sentence);
        if (note) messages.push(enteredNotCompleted(enteredAmount(note)));
        if (storePaidTotalMoved(saved, today)) {
          const others = messages.join(' ') || null;
          messages.push(totalChanged(saved, today));
          setToldTotal({ message: messages.join(' '), others, totalMinor: today.totalMinor });
        }
        resetSale(null, builder, restoredTax);
        if (builderNow.current === builder) {
          resumedSales.add(today.id);
          if (successors.length) seenFinished.add(today.id);
          markEntered(note);
          markDiscountsRemoved(discountsRemovedOf(data));
          restart.current = restartLegsOf(builder.getSnapshot().payments, isCartCopy(data) || 'unfinished' in saved ? undefined : saved.restart ?? noRestartLegs, canLookUp, saved.restart);
          lookUp = builder;
          if (refuse) markSettleOnly(true); // its coupons and rates stay as parked, so nothing prices or tells them again
          else applied.current = kept;
          if (keepTaxRates && !refuse) parkedHold.current = { legIds: (source.payments ?? []).filter((p) => countsTowardPaid(p) || isInMotion(p)).map((p) => p.id), last: builder.getSnapshot() };
          resumedLegIds.current = (source.payments ?? []).filter(isLiveLeg).map((p) => p.id);
          // A pre-4.2 leg voided before the park carries no takenAt and holds no money the till still has: it is dropped (desk, 23 Nov).
          resumedTakenIds.current = builder.getSnapshot().payments.filter((p) => !p.locked && legStatus(p) === 'captured' && p.takenAt === undefined).map((p) => p.id);
          if (keep && !refuse) { keptCoupons.current = (source.exemptedFrom ?? source).coupons; keptLegIds.current = source.payments.filter(isLiveLeg).map((p) => p.id); }
          appliedWith.current = kept.size && !refuse ? codes : null;
          generation.current++;
        }
        const heldSnapshot = builder.getSnapshot();
        const heldResets = resets.current;
        // A late patch can win the race with removal. Accept only the marks we restored.
        if (heldSnapshot.payments.some(p => p.providerTaken)) {
          const latest = doc.getLatest(), taxed = saved.exemptedFrom;
          const mark = (p: Payment) => heldSnapshot.payments.some(leg => leg.id === p.id && leg.providerTaken) ? { ...p, providerTaken: true } : p;
          const expected = { ...saved, payments: saved.payments.map(mark),
            ...(taxed ? { exemptedFrom: { ...taxed, payments: taxed.payments.map(mark) } } : {}) };
          if (latest.toJSON().data === JSON.stringify(expected)) doc = latest;
        }
        const stored = doc.toJSON();
        const keepLive = liveDraftFor(heldSnapshot, liveRecord(data) ?? { parkedBy: saved.parkedBy, unfinished: unfinishedRecord(data) });
        if (taken()) {
          resetSale(); lookUp = undefined;
          return 'That parked sale is no longer there';
        }
        unmarkLeft(drafts, draftId); // open again: a removal still planned must not take the claimed copy
        // Claim the revision we read. If autosaving, the claim itself stores the live sale.
        try {
          if (keepLive) {
            liveDraftId.current = draftId;
            liveDraftIn.current = opts.drafts;
            liveHome.current = { ...keepLive, drafts: opts.drafts };
            await liveWrite(opts.drafts, heldSnapshot, keepLive, doc)();
          } else await doc.remove();
        }
        catch (error) {
          const now = builderNow.current;
          if (resets.current === heldResets) {
            if (keepLive) liveDraftId.current = undefined;
            if (now.getSnapshot() !== heldSnapshot) {
              try { await writeHeld(opts.drafts, now); }
              catch { throw error; }
            }
            resetSale(); lookUp = undefined;
          }
          throw error;
        }
        if (keepLive && resets.current !== heldResets) await doc.getLatest().remove();
        if (unmounted.current) {
          const now = builderNow.current;
          if (resets.current === heldResets && now.getSnapshot() !== heldSnapshot) await writeHeld(opts.drafts, now);
          else {
            await opts.drafts.upsert(stored);
            for (const leg of saved.payments) {
              if (lateTaken.has(lateTakenKey(draftId, leg.id))) await markDraftTaken(opts.drafts, draftId, leg.id);
            }
          }
          lookUp = undefined;
          return RESUME_SCREEN_CLOSED;
        }
        if (messages.length) setError(messages.join(' '));
        return null;
      } finally { endMove(); if (lookUp) void lookUpRestored(lookUp); }
    },
    /**
     * Opens the parked draft `draftId`, or an empty sale for null (New), as a tab switch (u19, v2 cart/tabs.tsx):
     * parks the current sale first when it has lines, fees or shipping (a receipt is done and is not parked).
     * The inner resume takes over the move until removal finishes, so its restore lookup starts after the move.
     * A partly paid sale parks with its payments, from the cart and from the tender stage. Refused, changing nothing: while saving, while a reader
     * collect runs (park's sentence), an unresolved partial charge, a payment in motion, an amount entered but not taken, the tender stage with nothing
     * taken or nothing due (SALE_IN_TENDER), and an empty sale holding a taken payment (SALE_PARTLY_PAID). A copy that another order finished parks
     * when that order holds its payments; else the refusal says what to give back. Resolves to a refusal (park's, or `resume`'s for the chosen draft), or null.
     * Refused with `REGISTER_CLOSING` while a close for this register is in flight (#1275).
     */
    async switchSale(draftId: string | null): Promise<string | null> {
      if (locked()) return SALE_SAVING;
      if (registerClosing()) return REGISTER_CLOSING;
      if (!opts.drafts) throw new Error('useSale: switchSale() needs the drafts option');
      const asked = builderNow.current;
      if (draftId === asked.getSnapshot().id) return null;
      let successors: PosOrder[] = [];
      // Read before the move starts: a move refuses the reader's answer. A failed read leaves the checks of any other sale below.
      if (opts.orders && stageNow.current.kind !== 'receipt' && canBeFinishedElsewhere(asked.getSnapshot())) {
        successors = await successorsOf(opts.orders, asked.getSnapshot().id).catch(() => []);
        if (builderNow.current !== asked || locked()) return SALE_SAVING;
        if (registerClosing()) return REGISTER_CLOSING;
      }
      startMove();
      try {
        const builder = builderNow.current;
        const snapshot = builder.getSnapshot(), { payments } = snapshot;
        if (stageNow.current.kind !== 'receipt') {
          // A captured payment `setTender` would replace: nobody took it, but in a draft it would come back as taken.
          const giveBack = successors.length ? giveBackSentence({ ...snapshot, payments: payments.filter((p) => !preFilled(p)) }, successors) : null;
          if (giveBack) return giveBack;
          // Another order finished this sale and holds every payment here: parked, and cleared when it is opened again.
          const finishedCopy = successors.length > 0, inTender = stageNow.current.kind === 'tender';
          if (collecting.current > 0) return 'Finish or cancel the payment before parking the sale';
          if (payments.some(hasUnresolvedPartial)) return PARTIAL_UNRESOLVED;
          if (!finishedCopy && payments.some(isInMotion)) return PAYMENT_IN_MOTION;
          if (payments.some(preFilled) && (inTender || finishedCopy || snapshot.balanceDueMinor > 0)) return SALE_IN_TENDER;
          if (inTender && !finishedCopy && !partlyPaid(snapshot)) return SALE_IN_TENDER;
          if (snapshot.lineItems.length || snapshot.fees?.length || snapshot.shipping?.length) {
            const refused = await writeParked(opts.drafts, snapshot); if (refused) return refused;
            if (builderNow.current !== builder || builder.getSnapshot() !== snapshot) return 'The sale changed while it was being parked; park it again';
          } else if (holdsTakenPayment()) return SALE_PARTLY_PAID;
        }
        resetSale();
        return draftId === null ? null : resumeDuringSwitch(draftId);
      } finally { endMove(); }
    },
    /** Null while `finishedElsewhere` is set: the order that finished the sale has settled the payments it holds. `discardAndPayBack()` refuses that by itself. */
    discardPayBack: () => {
      const preview = finishedElsewhere === null ? discardPayBack() : null;
      const refusal = enteredSentence();
      return preview && !('refusal' in preview) && refusal ? { refusal } : preview;
    },
    readerPaymentTaken,
    /**
     * Pay back every carried leg on the refused original, then discard the live draft.
     * Refused with `REGISTER_CLOSING`, changing nothing, while a close for this register is in flight (#1275), and with `SALE_SAVING` while the sale is parking, resuming or switching.
     */
    async discardAndPayBack(): Promise<string | null> {
      if (locked()) return SALE_SAVING;
      if (moving.current > 0) { setError(SALE_SAVING); return SALE_SAVING; }
      if (registerClosing()) { setError(REGISTER_CLOSING); return REGISTER_CLOSING; }
      const entry = enteredSentence();
      if (entry) { setError(entry); return entry; }
      setSaving(true);
      let captured!: Omit<SalePaidBack, 'seq'>;
      const save = async (): Promise<string | null | { refusal: string }> => {
        const preview = discardPayBack();
        if (!preview) return REOPEN_DISCARD_PAY_BACK_UNAVAILABLE;
        if ('refusal' in preview) return preview.refusal;
        const { orders } = opts;
        if (!orders) return DISCARD_PAY_BACK_FAILED;
        const builder = builderNow.current, snapshot = builder.getSnapshot(), { id, payments, currency } = snapshot;
        const methods = opts.paymentMethods ?? defaultPaymentMethods(), owedMinor = payBackPlan(snapshot, methods)?.owedMinor ?? 0;
        const goneVariant = snapshot.reopenedFor === 'unknown_variant';
        const sessionClosed = (data?: { sessionId?: string; lateSessionId?: string }) => goneVariant ? REOPEN_SESSION_CLOSED
          : overpaidOtherSession(data, formatMoney({ amount: owedMinor, currency }) ?? `${owedMinor} ${currency}`);
        const openId = await openSessionId();
        const barred = (data: { sessionId?: string; lateSessionId?: string; payments: readonly { sessionId?: string; soldInSessionIds?: readonly string[] }[] }) =>
          data.payments.some((leg) => !sessionAllows(payBackSessionOf(leg, data, openId) ?? (goneVariant ? undefined : data.lateSessionId), openId));
        if (openId === undefined) {
          const refused = (await orders.findOne(id).exec())?.toJSON();
          if (goneVariant || (refused && barred(refused))) return sessionClosed(refused);
        }
        if ((await successorsOf(orders, id)).length) return DISCARD_PAY_BACK_DONE;
        const doc = await orders.findOne(id).exec();
        if (!doc) return DISCARD_PAY_BACK_FAILED;
        const original = doc.toJSON(), total = capturedMinor(payments.filter((leg) => leg.reopened));
        const check = (data: typeof original): { cuts: PayBackCut[] } | { refusal: string } => {
          if (data.syncStatus !== 'rejected' || !REOPENABLE_CODES.includes(data.error?.code ?? '') || data.storeOrderId !== undefined
            || data.payments.some((leg) => (leg.paidBackMinor ?? 0) > 0)) return { refusal: DISCARD_PAY_BACK_DONE };
          if (barred(data)) return { refusal: sessionClosed(data) };
          const plan = discardPlan(data.payments);
          if (plan.refusal !== undefined) return { refusal: plan.refusal };
          return plan.totalMinor === total ? plan : { refusal: DISCARD_PAY_BACK_FAILED };
        };
        const first = check(original);
        const stale = 'refusal' in first && first.refusal === DISCARD_PAY_BACK_DONE && discardedWithPayBack(original);
        if ('refusal' in first && !stale) return first.refusal;
        let refusal: string | null = null;
        if (!stale) paidBackOn.current = builder;
        if (!stale) await doc.incrementalModify((data) => {
          const plan = check(data);
          refusal = 'refusal' in plan ? plan.refusal : null;
          if ('cuts' in plan) {
            data.payments = markPayBackCuts(data.payments, plan.cuts);
            data.attentionHandledFor = data.commandId;
            data.updatedAt = new Date().toISOString();
          }
          return data;
        });
        if (refusal) return refusal;
        try { await (await opts.drafts?.findOne(id).exec())?.remove(); } catch { /* The original already records the pay-back. */ }
        if (stale) return first;
        captured = { currency, totalMinor: preview.totalMinor, refunds: preview.cuts.filter((cut) => cut.kind === 'terminal_refund_owed').map((cut) => {
          const leg = payments.find((payment) => payment.id === cut.paymentId)!;
          return { minor: cut.minor, method: payBackDescriptor(methods, leg)?.title?.trim() || (cut.atProvider ? leg.methodId ?? leg.method : undefined),
            ...(cut.atProvider ? { atProvider: true as const } : {}) };
        }) };
        return null;
      };
      const attempt = save().catch(() => DISCARD_PAY_BACK_FAILED);
      inFlight.current = attempt.then(() => undefined);
      const outcome = await attempt;
      inFlight.current = null;
      setSaving(false);
      if (typeof outcome !== 'string') resetSale();
      if (outcome === null) setPaidBack({ ...captured, seq: ++paidBackSeq.current });
      const refusal = typeof outcome === 'string' ? outcome : outcome?.refusal ?? null;
      if (refusal) setError(refusal);
      return refusal;
    },
    /** Discards the current sale (nothing is parked) and starts an empty one; refused while saving, once a leg of an unfinished sale took or holds money, or in the tender stage.
     * A reopened sale's locked store legs do not stop it closing; the store order stays reopened, as in v2. A payment on it is refused with `finishedElsewhere` while that is set. */
    closeSale(): string | null {
      if (locked()) return SALE_SAVING;
      if (enteredNow.current) return finishedElsewhere ?? enteredSentence();
      const snapshot = builderNow.current.getSnapshot(), { payments } = snapshot;
      if (payments.some(hasUnresolvedPartial)) return PARTIAL_UNRESOLVED;
      if (finishedElsewhere === null && stageNow.current.kind !== 'receipt' && (snapshot.reopenedFor === 'unknown_variant' ? payBackDraft() && goneLineWayOut(snapshot) === 'discard' : discardPayBack())) return REOPEN_DISCARD_PAY_BACK;
      if (stageNow.current.kind !== 'receipt' && (capturedMinor(payments.filter((payment) => !payment.locked)) > 0 || payments.some(isInMotion))) return finishedElsewhere ?? SALE_PARTLY_PAID;
      if (stageNow.current.kind === 'tender') return SALE_IN_TENDER;
      resetSale();
      return null;
    },
    /**
     * Continue after a failed save whose order is confirmed stored (`canContinue`): exactly `newSale()`.
     * The order stays pending in the outbox, which will send it; it isn't handed to `onSaleCompleted` again, and
     * its receipt is not shown. Otherwise does nothing.
     */
    continueSale() {
      if (moving.current > 0) return setError(SALE_SAVING);
      if (pending.current && confirmed.current === pending.current) result.newSale();
    },
  };
  const resumeDuringSwitch = result.resume;
  result.resume = (draftId, options) => {
    if (moving.current > 0) { setError(SALE_SAVING); return Promise.resolve(SALE_SAVING); }
    return resumeDuringSwitch(draftId, options);
  };
  async function lookUpRestored(builder: OrderBuilder) {
    const { payments } = builder.getSnapshot();
    for (const legId of restartLegsOf(payments, restart.current, canLookUp).unknown) {
      if (builderNow.current !== builder) return;
      if (!isUuid(legId)) continue;
      const lookup = lookupFor(payments.find(leg => leg.id === legId)!);
      if (!lookup) continue;
      try { await result.settleTerminalLeg({ legId, ...lookup, transport: lookup.driver.status$.get().reader?.transport ?? 'network' }); } catch { continue; }
    }
  }
  // Cleared, not hidden: a payment taken later must not bring the notice back.
  const restoredLapsed = !!restored && !entered && !order.payments.some(stands);
  useEffect(() => { if (restoredLapsed) setRestored(null); }, [restoredLapsed]);
  const checkedSession = useRef<string>(undefined);
  // Asked again when these payments, the session or its status, the register or the app's member changes; `switchMap` drops a late answer to an older question.
  const { earlierCash, registerId: askingRegister } = opts, askingSession = opts.session?.id, askingSessions = opts.session?.sessions;
  const noSessionLegs = JSON.stringify(order.payments.filter(takenNoSession).map(({ id, noSessionRegisterId, takenAt }) => ({ paymentId: id, noSessionRegisterId, takenAt })));
  useEffect(() => {
    const legs: { paymentId: string; noSessionRegisterId: string; takenAt?: string }[] = JSON.parse(noSessionLegs);
    const forget = (asked?: string) => {
      const had = noSession.current.answers.size > 0;
      noSession.current = { asked, sessionId: askingSession, registerId: askingRegister, answers: new Map() };
      if (had) bumpRestart((n) => n + 1);
    };
    if (!legs.length || !earlierCash?.noSessionCash || earlierCash.sessionsOff()) return forget();
    const status$: Observable<string | undefined> = askingSession !== undefined && askingSessions
      ? watchFresh(askingSessions, { selector: { id: askingSession } }).pipe(map((rows) => rows[0]?.status), distinctUntilChanged()) : of(undefined);
    const asking = status$.pipe(switchMap((status) => {
      const asked = JSON.stringify([noSessionLegs, askingSession, status, askingRegister]);
      if (noSession.current.asked !== asked) forget(asked);
      return Promise.all(legs.map(async (leg) => {
        try { return await earlierCash.noSessionCash!(leg); } catch { return 'unanswered' as const; }
      }));
    })).subscribe({
      next: (answers) => {
        const kept = noSession.current.answers;
        if (legs.every(({ paymentId }, i) => kept.get(paymentId) === answers[i])) return;
        noSession.current.answers = new Map(legs.map(({ paymentId }, i) => [paymentId, answers[i]]));
        bumpRestart((n) => n + 1);
      },
      error: () => forget(),
    });
    return () => asking.unsubscribe();
  }, [noSessionLegs, askingSession, askingSessions, askingRegister, earlierCash]);
  const countedSale = useRef<string>(undefined); // the id this till counts in `mountedSales`
  useEffect(() => {
    const id = order.id;
    mountedSales.set(id, (mountedSales.get(id) ?? 0) + 1);
    countedSale.current = id;
    mountedSalesChanged.next();
    return () => {
      countedSale.current = undefined;
      const count = mountedSales.get(id)! - 1;
      if (count === 0) mountedSales.delete(id);
      else mountedSales.set(id, count);
      mountedSalesChanged.next();
    };
  }, [order.id]);
  useEffect(() => () => {
    const id = retry.current?.id;
    stopRetry();
    clearTimeout(leftRetry.current.timer);
    leftRetry.current = { step: 0 }; // React can run this effect again with the refs kept, and a cleared timer would block every later plan
    const { opts: now, queueLiveDraft } = autosaveNow.current, sale = builderNow.current.getSnapshot();
    if (id === sale.id && !mountedSales.has(id) && stageNow.current.kind !== 'receipt' && now.drafts && liveDraftFor(sale)) registerLastWrite(sale.id, queueLiveDraft(now.drafts, true));
    // An ordinary write may still be queued: the next till waits for it too, or it would read the copy from before it.
    else registerLastWrite(sale.id, autosaves.current);
  }, []);
  useEffect(() => {
    const { drafts, orders, registerId } = opts, sessionId = opts.session?.id;
    if (!drafts || !orders || opts.autosave === false || !sessionId || checkedSession.current === sessionId ||
      stageNow.current.kind !== 'cart' || busy() || moving.current !== 0) return;
    checkedSession.current = sessionId;
    const record = (orderId: string, outcome: 'stored' | 'restored' | 'unfinished') =>
      recordRegisterFact({ kind: 'sale-restored', registerId, sessionId, orderId, outcome });
    const failed = (error: unknown) => {
      try {
        recordRegisterFact({ kind: 'sale-autosave-failed', orderId: '', sessionId, registerId, error: error instanceof Error ? error.message : String(error) });
      } catch { /* A failing sink must not stop the sale. */ }
    };
    void (async () => {
      const wait = async (running: Promise<void>[]) => {
        await ended(running, opts.saveTimeoutMs);
        if (unmounted.current) return false;
        if (autosaveNow.current.opts.session?.id !== sessionId) {
          if (checkedSession.current === sessionId) checkedSession.current = undefined;
          return false;
        }
        return true;
      };
      const last = runningLastWrites();
      if (last.length && !await wait(last)) return;
      const rows = await readFresh(drafts, { selector: {} });
      const liveFrom = (draftsRead: typeof rows) => draftsRead.flatMap(({ id, data }) => {
        const live = liveRecord(data);
        return live && !mountedSales.has(id) ? [{ id, data, live }] : [];
      });
      let liveDrafts = liveFrom(rows);
      const running = liveDrafts.flatMap(({ id }) => runningCompletions(id));
      if (running.length) {
        if (!await wait(running)) return;
        liveDrafts = liveFrom(await readFresh(drafts, { selector: {} }));
      }
      const remaining = [], finished = [];
      for (const draft of liveDrafts) {
        // Left by newSale() or finished: only its removal is tried again, for the app may hold a copy of its own.
        if (isLeft(drafts, draft.id)) { void queueRemoval(drafts, draft.id); continue; }
        const stored = await readFresh(orders, { selector: { saleId: draft.id } });
        const sale: Order = JSON.parse(draft.data), note = enteredPaymentOf(draft.data);
        const unmatched = note && unmatchedEntry(sale, note, stored);
        if (stored.length && !unmatched && !unheldPayments(sale.payments, stored.flatMap(row => row.payments), paymentMadeFrom).length) {
          finished.push(draft.id);
        } else {
          const park = runningCompletions(draft.id).length > 0 || (stored.length > 0 && (!!sale.storeOrder || (!unmatched && giveBackSentence(sale, stored) === null)));
          remaining.push({ ...draft, park });
        }
      }
      for (const id of finished) {
        const doc = await drafts.findOne(id).exec();
        await doc?.remove();
        record(id, 'stored');
      }
      let newest: (typeof liveDrafts)[number] | undefined;
      for (const draft of remaining) {
        if (!draft.park && draft.live.sessionId === sessionId && draft.live.registerId === registerId &&
          eligibleLegs(draft.data) &&
          (!newest || draft.live.at > newest.live.at)) newest = draft;
      }
      const cart = builderNow.current.getSnapshot();
      let restoredId: string | undefined;
      if (newest && stageNow.current.kind === 'cart' && !cart.lineItems.length && !cart.fees?.length && !cart.shipping?.length && !cart.payments.length &&
        // A restore that throws counts as refused, so the loop below still lists every stored sale.
        await result.resume(newest.id, { keepParkedPrices: true }).catch(failed) === null) {
        restoredId = newest.id;
        if (builderNow.current.getSnapshot().payments.some(stands) || enteredNow.current) setRestored({ at: new Date().toISOString() });
        record(newest.id, 'restored');
      }
      for (const { id, data, live, park } of remaining) {
        // After a failed restore this till's own count can outlast the sale until the next render; only another till's count holds it.
        const own = countedSale.current === id && builderNow.current.getSnapshot().id !== id ? 1 : 0;
        if (id === restoredId || (mountedSales.get(id) ?? 0) > own) continue;
        if (isLeft(drafts, id)) { void queueRemoval(drafts, id); continue; } // left while this read the orders
        if (!await demoteLiveDraft(drafts, id, new Date().toISOString(), live)) continue;
        record(id, 'unfinished');
        const reason = park ? 'not-restored' : live.registerId !== registerId ? 'other-register' : live.sessionId !== sessionId ? 'other-session' :
          !eligibleLegs(data) ? 'card-payment' : 'not-restored';
        setDemoted((previous) => previous.some((entry) => entry.id === id) ? previous : [...previous, { id, reason }]);
      }
    })().catch(failed);
  });
  // #3627: an open copy whose sale a stored order finished, left by a till that stopped before it could remove it. With or without a session.
  const { drafts: draftsNow, orders: ordersNow, autosave } = opts;
  useEffect(() => {
    if (!draftsNow || !ordersNow || autosave === false) return;
    let over = false;
    // A discarded copy keeps its open mark: it is the only record of the approval, and the closing report reads it.
    const waiting = (id: string, data: string) => !!openRecord(data) && !discardedRecord(data) && !mountedSales.has(id);
    const read = async () => (await readFresh(draftsNow, { selector: {} })).filter(({ id, data }) => waiting(id, data));
    void (async () => {
      const { saveTimeoutMs } = autosaveNow.current.opts, last = runningLastWrites();
      if (last.length) await ended(last, saveTimeoutMs);
      await null; // always: the check for live copies above reads the drafts first
      if (over) return;
      let copies = await read();
      const running = copies.flatMap(({ id }) => runningCompletions(id));
      if (running.length) {
        await ended(running, saveTimeoutMs);
        if (over) return;
        copies = await read();
      }
      for (const { id, data } of copies) {
        if (over) return;
        if (runningCompletions(id).length) continue;
        if (isLeft(draftsNow, id)) { void autosaveNow.current.queueRemoval(draftsNow, id); continue; }
        try {
          const stored = await successorsOf(ordersNow, id), sale: Order = JSON.parse(data), note = enteredPaymentOf(data);
          if (stored.length && !(note && unmatchedEntry(sale, note, stored)) && !unheldPayments(sale.payments, stored.flatMap(row => row.payments), paymentMadeFrom).length) {
            const doc = await draftsNow.findOne(id).exec(), now = doc?.toJSON().data;
            // The very copy that was judged: a till may have opened it, or changed its payments, since.
            if (!over && now === data && waiting(id, now)) await doc!.remove();
          }
        } catch { /* The copy stays, and resume() refuses it. */ }
        try {
          // #2898: still stored, so the cashier is told. A resume in flight may be opening this very copy: its end decides.
          let kept = (await draftsNow.findOne(id).exec())?.toJSON().data;
          while (!over && moving.current > 0) {
            await new Promise(resolve => { setTimeout(resolve, 50); });
            kept = (await draftsNow.findOne(id).exec())?.toJSON().data;
          }
          if (over) return;
          if (!kept || !waiting(id, kept) || builderNow.current.getSnapshot().id === id || runningCompletions(id).length || isLeft(draftsNow, id)) continue;
          const reason = eligibleLegs(kept) ? 'not-restored' : 'card-payment', told = JSON.stringify([id, openRecord(kept)!.at]);
          if (toldCopies.has(told)) continue;
          toldCopies.add(told);
          setDemoted((previous) => previous.some((entry) => entry.id === id) ? previous : [...previous, { id, reason }]);
        } catch { /* Unreadable: it stays on the parked list, and the next start asks again. */ }
      }
    })().catch(() => { /* Unreadable drafts: every copy stays, and resume() asks again. */ });
    return () => { over = true; };
  }, [draftsNow, ordersNow, autosave]);
  return result;
}
