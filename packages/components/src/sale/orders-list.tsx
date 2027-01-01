import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { type PosRefund, captureStates, payBackDescriptor, refundPartsOf, terminalRefundOwedMinor } from '@tallyui/pos';
import { useFormatMoney, useOptionalConnector, knownWarnings, type PaymentMethodDescriptor, type SettleOutcome } from '@tallyui/core';
import { adminRejected, canCancelOnStore, canPayRestOnStore, canReverseOnStore, captureNotPaid, extrasNotSent, isRequeueableOrder, isTimeRefusal, needsAdminReasonOf, needsAttention, noteDelivery, payBackSessionOf, refundDueOf, REOPENABLE_CODES, settledOnStore, storeOrderLeft, TILL_SESSION_CLOSED, tillPayments, unrecordedLegs, UPDATE_UNSENDABLE, type OutboxState, type PosOrder, type ReopenRefusal, type TakenOverSession } from '@tallyui/pos';
import { orderReference } from './order-reference';
import { shortTime } from './since-text';
import { TakenOverEntries } from './taken-over-entry';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useIntlLocale, useT } from '../i18n';
import { Skeleton } from '../ui/skeleton';

/** One order from the store's own history (ADR-052 amendment 1), mapped by the app from its platform. */
export type OrderHistoryRow = {
  id: string; clientOrderId?: string; reference: string; placedAt: string;
  totalMinor: number; currency: string; itemCount: number; stateLabel: string;
};

// v2's syncing row count (data-table/index.tsx:204).
const SYNCING_SKELETON_ROWS = 5;
const STATUS_KEYS = { pending: 'orders.status_pending', applied: 'orders.status_applied', rejected: 'orders.status_rejected' };
/** `figures_mismatch`'s labels; a field a newer store sends that isn't here is shown by its raw name. */
const FIGURE_LABELS = new Map([['subtotalMinor', 'common.subtotal'], ['taxMinor', 'common.tax'], ['discountMinor', 'common.discount']]);
/** A rejected sale's line in the cashier's words, by the store's error code (#269). The store's own message goes to the
 * sync log (the outbox logs it), never here. */
const REFUSAL_KEYS = new Map([
  ['invalid_payload', 'orders.refusal_invalid_payload'],
  ['unsupported_version', 'orders.refusal_unsupported_version'],
  ['idempotency_mismatch', 'orders.refusal_idempotency_mismatch'],
  ['store_configuration', 'orders.refusal_store_configuration'],
  ['platform_error', 'orders.refusal_platform_error'],
  ['internal_error', 'orders.refusal_internal_error'],
  ['insufficient_stock', 'orders.refusal_insufficient_stock'],
  ['unsupported_tax_mode', 'orders.refusal_unsupported_tax_mode'],
  ['unknown_variant', 'orders.refusal_unknown_variant'],
  ['invalid_quantity', 'orders.refusal_invalid_quantity'],
  ['underpaid', 'orders.refusal_underpaid'],
  ['unsupported_currency', 'orders.refusal_unsupported_currency'],
  ['coupon_invalid', 'orders.refusal_coupon_invalid'],
  ['total_mismatch', 'orders.refusal_total_mismatch'],
  ['store_precision', 'orders.refusal_store_precision'],
  ['store_order_paid', 'orders.refusal_store_order_paid'],
  ['store_order_changed', 'orders.refusal_store_order_changed'],
  ['store_order_gone', 'orders.refusal_store_order_gone'],
  ['store_refused', 'orders.refusal_store_refused'],
]);
// Any other code, or none: platform_error's sentence, as the generic fallback (approved by the Front desk, 2026-09-30).
const refusalKey = (code: string | undefined) => REFUSAL_KEYS.get(code ?? '') ?? 'orders.refusal_platform_error';
/** reopenRefusedOrder's refusal reasons as the cashier reads them. A Record, so a new pos ReopenRefusal fails typecheck until it has a key. */
const REOPEN_REFUSAL_KEY_BY_REASON: Record<ReopenRefusal, string> = {
  not_found: 'orders.reopen_refused_not_found',
  store_order: 'orders.reopen_refused_store_order',
  not_rejected: 'orders.reopen_refused_not_rejected',
  code_not_reopenable: 'orders.reopen_refused_code_not_reopenable',
  paid_back: 'orders.reopen_refused_paid_back',
  already_replaced: 'orders.reopen_refused_already_replaced',
  session_closed: 'orders.reopen_refused_session_closed',
  carried_draft_exists: 'orders.reopen_refused_carried_draft_exists',
  discarded_draft: 'orders.reopen_refused_discarded_draft',
  coupon_carry_inexact: 'orders.reopen_refused_coupon_carry_inexact',
  open_in_cart: 'orders.reopen_refused_open_in_cart',
  returned_line: 'orders.reopen_refused_returned_line',
};
/** Looked up through a Map, so a stray code such as 'toString' never reaches Object.prototype; any other reason shows the generic line, never the code. */
const REOPEN_REFUSAL_KEYS = new Map<string, string>(Object.entries(REOPEN_REFUSAL_KEY_BY_REASON));

/** Keeps an unparseable value as is, like medusapos's date util, since `Intl` throws on an invalid date. */
function defaultFormatDate(iso: string, locale: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export type OrderSyncNoticesProps = {
  order: PosOrder;
  /** The outbox's `state.stuck`, as OrdersList takes it. */
  stuck?: OutboxState['stuck'];
  /** Rendered between the notes (note not sent) and the store's warnings: OrdersList's Retry goes here. */
  children?: ReactNode;
  /**
   * The resend button the store_configuration and update-unsendable sentences tell the cashier to press. Undefined (the
   * default) gives the catalogue's own sentence, which names Retry; a string is the label of the button the app renders
   * as `children`; `null` means no resend button is shown, so the sentences name none.
   */
  retryLabel?: string | null;
};

/** The per-sale sync notices OrdersList shows under each order, for an app's own order screen. */
export function OrderSyncNotices({ order, stuck, children, retryLabel }: OrderSyncNoticesProps) {
  const t = useT();
  const locale = useIntlLocale();
  const formatMoney = useFormatMoney();
  // The order's own stuck entry: its clock and latest reason, not the earliest across all stuck orders.
  const stuckEntry = order.syncStatus === 'pending' ? stuck?.orders.find((entry) => entry.commandId === order.commandId) : undefined;
  const pushedReference = stuckEntry?.pushed?.displayId?.replace(/^#/, '');
  const needsAdminReason = stuckEntry ? needsAdminReasonOf(stuckEntry.reason) : undefined;
  const left = storeOrderLeft(order);
  const leg = typeof order.error?.data?.clientPaymentId === 'string' ? order.payments.find((payment) => payment.id === order.error?.data?.clientPaymentId) : undefined;
  // #1101: the store created this order, so invalid_payload's "a form the store can't read" would be wrong.
  const refusalCode = left && order.error?.code === 'invalid_payload' ? 'platform_error' : order.error?.code;
  const resend = (retry: string, press: string, noButton: string) => retryLabel === undefined ? t(retry) : retryLabel === null ? t(noButton) : t(press, { label: retryLabel });
  const sentence = order.syncStatus === 'rejected'
    ? order.storeOrderId !== undefined && ['reopen_required', 'revision_conflict'].includes(order.error?.code ?? '')
      ? t('orders.reopen_again') : order.error?.code === 'payment_unverified'
      ? leg ? t('orders.refusal_payment_unverified_amount', { amount: formatMoney({ amount: leg.amountMinor, currency: order.currency }) }) : t('orders.refusal_payment_unverified')
      // ADR-107: the store no longer takes a payment marked as taken with no session open.
      : order.error?.code === 'invalid_payload' && order.error.data?.paymentWithoutSession === 1
      ? resend('orders.refusal_no_session', 'orders.refusal_no_session_press', 'orders.refusal_no_session_no_button')
      // #3593: only the sale's time was refused, and a Retry sends the time of the Retry.
      : isTimeRefusal(order.error)
      ? resend('orders.refusal_time', 'orders.refusal_time_press', 'orders.refusal_time_no_button')
      : refusalCode === 'store_configuration'
      ? resend('orders.refusal_store_configuration', 'orders.refusal_store_configuration_press', 'orders.refusal_store_configuration_no_button')
      : t(refusalKey(refusalCode))
    : order.syncStatus === 'pending' && order.error?.code === UPDATE_UNSENDABLE
    ? retryLabel === undefined ? t('pos_sale.update_unsendable_message') : retryLabel === null ? t('orders.update_unsendable_no_button') : t('orders.update_unsendable_press', { label: retryLabel })
    : undefined;
  const extras = extrasNotSent(order);
  // #1101: where the till's cancel, or pay of the rest, of the order the refused sale left on the store stands. Done, gone
  // and changed say it in place of the "left" line; refused and sending add to it. The store's code and message never show (#269).
  const kind = order.storeSettlement?.kind;
  const settlement = order.syncStatus === 'rejected' && (kind === 'cancel' || kind === 'pay' || (kind === 'reverse' && order.storeSettlement?.legs?.length)) ? order.storeSettlement : undefined;
  const reference = left?.reference ?? orderReference(order);
  const money = (amount: number) => formatMoney({ amount, currency: order.currency });
  const sum = (legs: { amountMinor: number }[]) => legs.reduce((total, leg) => total + leg.amountMinor, 0);
  const handBack = (method: string, amount: string | undefined) => t(method === 'cash' ? 'orders.leg_hand_back_cash' : 'orders.leg_hand_back_card', { amount });
  const legAmount = (method: string, amount: string | undefined) => t(method === 'cash' ? 'orders.leg_cash_amount' : 'orders.leg_card_amount', { amount });
  const parts = (...sentences: string[]) => sentences.filter(Boolean).join(' ');
  const changed = settlement?.capturedMinor ? t('orders.settlement_changed_paid', { reference, paid: money(settlement.capturedMinor) }) : t('orders.settlement_changed', { reference });
  // A pay's R: what the store had recorded at the refusal, plus each leg this till has recorded since.
  const recorded = money((left?.recordedMinor ?? 0) + sum(settlement?.payments?.filter((payment) => payment.done) ?? []));
  // What this till has recorded on the stored pay, on this press or an earlier one: true in every state.
  const doneMinor = sum(settlement?.payments?.filter((payment) => payment.done) ?? []);
  const nothing = doneMinor > 0 ? t('orders.recorded_from_till', { amount: money(doneMinor) }) : t('orders.nothing_recorded_from_till');
  let settledText = settlement?.kind === 'pay'
    ? settlement.state === 'done' ? t('orders.settlement_paid', { reference })
      : settlement.state === 'gone' ? t('orders.settlement_pay_gone', { reference, recorded })
        : settlement.state !== 'changed' ? undefined
          : settlement.storeStatus === 'completed' ? parts(t('orders.settlement_already_paid', { reference }), nothing)
            : parts(changed, nothing, t('orders.check_store_admin'))
    : settlement?.state === 'done' ? parts(t('orders.settlement_cancelled', { reference }), order.payments.length || kind === 'reverse'
      ? parts(t('orders.till_took', { legs: order.payments.map((leg) => handBack(leg.method, money(leg.amountMinor))).join('; ') }), t('orders.give_back_any')) : '')
      : settlement?.state === 'gone' ? t('orders.settlement_removed', { reference })
        : settlement?.state === 'changed' ? parts(changed, t('orders.nothing_cancelled_check'))
          : undefined;
  const pay = settlement?.kind === 'pay';
  let addedText = settlement?.state === 'refused' ? pay
    ? t('orders.rest_not_recorded', { reference, recorded, total: money(order.totalMinor) })
    : t('orders.not_cancelled_check', { reference })
    : settlement?.state === 'sending' ? pay ? t('orders.recording_rest_unfinished', { reference })
      : t('orders.cancelling_unfinished', { reference }) : undefined;
  if (settlement?.kind === 'reverse' && settlement.state !== 'done' && settlement.legs) {
    const legs = settlement.legs.flatMap((leg) => {
      const payment = order.payments.find(({ id }) => id === leg.paymentId);
      return payment ? [{ ...payment, done: leg.done }] : [];
    });
    const taken = legs.filter((leg) => leg.done).map((leg) => handBack(leg.method, money(leg.amountMinor))).join('; ');
    const still = legs.filter((leg) => !leg.done).map((leg) => legAmount(leg.method, money(leg.amountMinor))).join('; ');
    const hasDone = settlement.legs.some((leg) => leg.done);
    settledText = undefined;
    addedText = undefined;
    if (settlement.state === 'gone') settledText = parts(t('orders.settlement_gone', { reference }), taken && t('orders.had_taken_off', { legs: taken }), taken && t('orders.give_back_any'), t('orders.check_store_admin'));
    else if (settlement.state === 'sending') addedText = parts(t('orders.cancelling_unfinished', { reference }), taken && t('orders.has_taken_off', { legs: taken }), taken && t('orders.give_back_any'), still && t('orders.not_confirmed_taken_off', { legs: still }));
    else if (hasDone) addedText = parts(t('orders.settlement_not_cancelled', { reference }), taken && t('orders.has_taken_off', { legs: taken }), taken && t('orders.give_back_any'), still && t('orders.still_paid_there', { legs: still }));
    else if (settlement.state === 'refused') addedText = t('orders.not_cancelled_check', { reference });
    else settledText = parts(changed, t('orders.nothing_taken_off_check'));
  }
  if ((kind === 'cancel' || kind === 'reverse') && order.storeSettlement?.code === TILL_SESSION_CLOSED) { settledText = undefined; addedText = t('orders.closed_session_notice'); }
  // A pay gone with money recorded on the store is not settled (`settledOnStore`): it stays a destructive line.
  const settled = !!settlement && settledOnStore(order);
  const states = captureStates(order);
  const shown = new Set<string>();
  return <>
    {stuckEntry ? <Text className="text-destructive">
      {/* A parked sale needs a manager; other retries keep the hour as the status line has it (numeric, #245), with no reason code. */}
      {/* #1280: only session_closed guarantees the store holds no order. */}
      {stuckEntry.pushed ? parts(
        pushedReference ? t('orders.pushed_order', { reference: pushedReference }) : t('orders.pushed_sale'),
        t(stuckEntry.firstFailedAt === undefined ? 'orders.payment_waiting_since_about' : 'orders.payment_waiting_since',
          { time: shortTime(stuckEntry.firstFailedAt ?? stuckEntry.since, locale) }),
        t(stuckEntry.reason === 'payment_in_motion' || stuckEntry.reason === 'wcpos_payment_locked'
          ? 'orders.payment_processing' : 'orders.check_store_admin'),
      ) : needsAdminReason !== undefined
        ? needsAdminReason === 'session_closed' ? t('orders.needs_admin_session_closed') : t('orders.needs_admin_sale')
        : stuckEntry.firstFailedAt === undefined ? t('orders.not_reached_since_about', { time: shortTime(stuckEntry.since, locale) }) : t('orders.not_reached_since', { time: shortTime(stuckEntry.firstFailedAt, locale) })}
    </Text> : null}
    {/* The code's sentence alone: the cashier sees no error code and never the store's message. */}
    {sentence && !settled ? <Text className="text-destructive">{sentence}</Text> : null}
    {settledText ? <Text testID={`order-settlement-${order.id}`} className={settled ? 'text-foreground' : 'text-destructive'}>{settledText}</Text> : null}
    {/* What the store had recorded at the refusal, not the order's state now. */}
    {/* An admin reject cancelled the store order (#2447): nothing is left on it. */}
    {left && !settledText && !adminRejected(order) ? <Text testID={`order-left-on-store-${order.id}`} className="text-destructive">
      {left.recordedMinor === 0
        ? t('orders.left_pending', { reference: left.reference })
        : t('orders.left_part_paid', { reference: left.reference, recorded: formatMoney({ amount: left.recordedMinor, currency: order.currency }), total: formatMoney({ amount: order.totalMinor, currency: order.currency }) })}
    </Text> : null}
    {addedText ? <Text testID={`order-settlement-${order.id}`} className="text-destructive">{addedText}</Text> : null}
    {/* A late sale (ADR-032) needs no Retry of its own; a rejected one still gets its Retry below. */}
    {order.lateSessionId !== undefined ? <Text className="text-foreground">{t('orders.late_not_in_closure')}</Text> : null}
    {order.countedInClosureOf !== undefined ? <Text className="text-foreground">{t('orders.counted_in_closure')}</Text> : null}
    {order.localWarnings?.map((warning, index) => <Text key={index} className="text-foreground">
      {warning.code === 'customer_omitted'
        ? t('orders.customer_field_not_sent', { field: warning.field })
        : t('orders.payment_reference_not_kept')}
    </Text>)}
    {/* A note that went below order.create 7 (ADR-083 condition 2); the receipt says the same sentence. */}
    {noteDelivery(order) === 'not_sent' ? <Text testID={`order-note-not-sent-${order.id}`} className="text-foreground">{t('common.note_not_sent')}</Text> : null}
    {/* A sale's tax ids or custom fields that went below order.create 12 (ADR-092 condition 1). */}
    {extras.taxIds ? <Text testID={`order-tax-ids-not-sent-${order.id}`} className="text-foreground">{t('orders.tax_ids_not_sent')}</Text> : null}
    {extras.taxIdsRemoval ? <Text testID={`order-tax-ids-removal-not-sent-${order.id}`} className="text-foreground">{t('orders.tax_ids_removal_not_sent')}</Text> : null}
    {extras.meta ? <Text testID={`order-meta-not-sent-${order.id}`} className="text-foreground">{t('orders.meta_not_sent')}</Text> : null}
    {extras.skuLineIds.length ? <Text testID={`order-sku-not-sent-${order.id}`} className="text-foreground">
      {((ids) => t(ids.length === 1 ? 'orders.sku_not_sent_single' : 'orders.sku_not_sent_several', {
        names: order.lines.filter((line) => ids.includes(line.id)).map((line) => line.name).join(', '),
      }))(extras.skuLineIds)}
    </Text> : null}
    {/* A custom line's virtual or downloadable fact that went below order.create 14 (ADR-099). */}
    {extras.virtualLineIds.length ? <Text testID={`order-virtual-not-sent-${order.id}`} className="text-foreground">
      {t('orders.virtual_not_sent', { names: order.lines.filter((line) => extras.virtualLineIds.includes(line.id)).map((line) => line.name).join(', ') })}
    </Text> : null}
    {extras.downloadableLineIds.length ? <Text testID={`order-downloadable-not-sent-${order.id}`} className="text-foreground">
      {t('orders.downloadable_not_sent', { names: order.lines.filter((line) => extras.downloadableLineIds.includes(line.id)).map((line) => line.name).join(', ') })}
    </Text> : null}
    {children}
    {knownWarnings(order.warnings, order.sentVersion).filter((warning) => warning.code !== 'register_session_unknown' && warning.code !== 'cashier_check_refused').map((warning, index) => {
      const id = warning.code === 'payment_capture_failed' || warning.code === 'payment_capture_uncertain' ? warning.clientPaymentId : undefined;
      const decided = id !== undefined && order.paymentOutcomes?.some(row => row.paymentId === id) ? states.get(id) : undefined;
      if (id !== undefined && decided) {
        if (shown.has(id)) return null;
        shown.add(id);
      }
      return <View key={index} className={decided?.state === 'captured' ? 'border-l-4 border-border pl-2' : 'border-l-4 border-warning pl-2'}><Text className="text-foreground">
      {warning.code === 'insufficient_stock'
        ? t('orders.warning_sold_without_stock', { quantity: warning.quantity, name: order.lines.find((line) => line.variantId === warning.variantId)?.name })
        : warning.code === 'tax_rate_mismatch'
        ? t('orders.warning_tax_rate_mismatch', { rate: (warning.ratePpm / 10000).toLocaleString(undefined, { maximumFractionDigits: 4 }),
          store: formatMoney({ amount: warning.serverMinor, currency: order.currency }), pos: formatMoney({ amount: warning.expectedMinor, currency: order.currency }) })
        : warning.code === 'customer_ignored'
        ? t('orders.warning_customer_ignored', { customerId: warning.customerId })
        : warning.code === 'figures_mismatch'
        ? t('orders.warning_figures_mismatch') + ' ' + warning.fields.map(({ field, tillMinor, serverMinor }) => {
          const key = FIGURE_LABELS.get(field);
          return t('orders.warning_figure_till_store', { label: key ? t(key) : field, till: formatMoney({ amount: tillMinor, currency: order.currency }),
            store: formatMoney({ amount: serverMinor, currency: order.currency }) });
        }).join(' ')
        : warning.code === 'line_figures_mismatch'
        ? ((n) => n === 1 ? t('orders.warning_line_figures_single') : t('orders.warning_line_figures_several', { n }))(new Set(warning.lines.map((line) => line.lineId)).size)
        : warning.code === 'payment_capture_failed' || warning.code === 'payment_capture_uncertain'
        ? (() => {
          const leg = order.payments.find((payment) => payment.id === warning.clientPaymentId);
          const amount = leg ? formatMoney({ amount: leg.amountMinor, currency: order.currency }) : undefined;
          if (decided?.state === 'captured') return leg ? t('orders.capture_decided_confirmed_amount', { amount }) : t('orders.capture_decided_confirmed');
          if (decided?.state === 'failed') return decided.holdReleased
            ? leg ? t('orders.capture_decided_released_amount', { amount }) : t('orders.capture_decided_released')
            : leg ? t('orders.capture_decided_hold_amount', { amount }) : t('orders.capture_decided_hold');
          if (warning.code === 'payment_capture_uncertain') return leg ? t('orders.capture_uncertain_amount', { amount }) : t('orders.capture_uncertain');
          return warning.holdReleased
            ? leg ? t('orders.capture_failed_released_amount', { amount }) : t('orders.capture_failed_released')
            : leg ? t('orders.capture_failed_hold_amount', { amount }) : t('orders.capture_failed_hold');
        })()
        : warning.bridgeMinor !== undefined
        ? t('orders.warning_rounding_bridge', { store: formatMoney({ amount: warning.serverMinor, currency: order.currency }),
          bridge: (warning.bridgeMinor > 0 ? '+' : '') + formatMoney({ amount: warning.bridgeMinor, currency: order.currency }), pos: formatMoney({ amount: warning.expectedMinor, currency: order.currency }) })
        : t('orders.warning_total_mismatch', { store: formatMoney({ amount: warning.serverMinor, currency: order.currency }), pos: formatMoney({ amount: warning.expectedMinor, currency: order.currency }) })}
      </Text></View>;
    })}
  </>;
}

/** The "Needs attention" (when not empty) and "Recent" orders, lifted from medusapos/app's orders screen (ADR-052).
 * `onRetry` is the outbox's `requeue`; `formatDate` replaces the app's date util; `footer` is the app's own content
 * (medusapos: the feedback link). The router and session redirect stay in the app. `stuck` is the outbox's
 * `state.stuck` (`useOrderOutbox`): those pending orders need attention too, each with its own entry's reason and since.
 * `onOpen` adds an Open button to each row that passes its order to the app.
 * `history` adds read-only store order rows to Recent (ADR-052 amendment 1).
 * `onReopen` adds Reopen to a Needs attention row the store refused with a reopenable code (`REOPENABLE_CODES`), not yet
 * reopened and with no store order: the app wires `reopenRefusedOrder`. When it refuses `coupon_carry_inexact` with a
 * `toCollectMinor`, the row offers "Reopen without the coupon", which calls it again with `{ withoutCoupons: true }`.
 * `onResume` adds Resume to a reopened row; the app resumes the parked sale, whose draft id is the order's id.
 * `heldSaleIds` lets a reopened row offer Reopen again once the till no longer holds its sale (its parked copy was discarded).
 * It must name every sale the till still holds: the parked sales AND the sale in the cart. A resumed reopened sale has no
 * parked copy, so without the cart's id the row would offer a second live copy of a paid sale. Absent: no reopened row does.
 * `openSessionId` must match the session of every till payment to offer or finish either store cancellation action.
 * `onCancelOnStore` adds "Cancel order on store" to a Needs attention row whose refused sale left an unpaid order on the
 * store (`canCancelOnStore`, #1101), asked in a confirm dialog first: the app wires `useOrderOutbox`'s `cancelOnStore`.
 * A cancel still `sending` is finished with no dialog. With it, such a row offers no Retry, except an `insufficient_stock`
 * refusal's, which reads "Try the payment again".
 * `onPayRestOnStore` adds "Pay the rest on store" to a Needs attention row whose refused sale left a part-paid order on
 * the store (`canPayRestOnStore`, #1101 slice 3), asked in a confirm dialog naming each leg to record (no money is taken):
 * the app wires `useOrderOutbox`'s `payRestOnStore`. A pay still `sending` is finished with no dialog. With it, a row
 * with money recorded on the store offers no Retry.
 * `takenOver` puts a card on top of Needs attention for each session another till took over (`takenOverSessions`, #3302),
 * also when no order needs attention: how many of its sales are on no closing report, and their total.
 * `onTakenOverHandled` adds "Mark as handled" to a card with a `markable` sale: the app wires `markTakenOverHandled` and
 * passes the new entries. */
export function OrdersList({ orders, refunds, paymentMethods, onRetry, formatDate: formatDateProp, footer, stuck, history, historyLoading = false, onOpen, onReopen, onResume, heldSaleIds, onCancelOnStore, onPayRestOnStore, onReverseOnStore, openSessionId, takenOver = [], registerName, onTakenOverHandled }: {
  orders: PosOrder[]; onRetry(orderIds: string[]): Promise<number>; formatDate?: (iso: string) => string; footer?: ReactNode;
  refunds?: readonly PosRefund[];
  /** The till's payment methods. With them, an owed refund whose method is not one of them says which method it is for. */
  paymentMethods?: readonly PaymentMethodDescriptor[];
  stuck?: OutboxState['stuck'];
  history?: OrderHistoryRow[];
  /** The app is still fetching the store's order history; while Recent is empty it draws skeleton rows instead of the empty line. */
  historyLoading?: boolean;
  onOpen?: (row: PosOrder | OrderHistoryRow) => void;
  onReopen?: (order: PosOrder, options?: { withoutCoupons: true }) => Promise<void>;
  onResume?: (order: PosOrder) => void;
  /** Every sale the till still holds: the parked sales and the sale in the cart (a resumed sale has no parked copy). */
  heldSaleIds?: readonly string[];
  openSessionId?: string;
  onCancelOnStore?: (order: PosOrder) => Promise<SettleOutcome | { kind: 'not_offered' }>;
  onPayRestOnStore?: (order: PosOrder) => Promise<SettleOutcome | { kind: 'not_offered' }>;
  onReverseOnStore?: (order: PosOrder) => Promise<SettleOutcome | { kind: 'not_offered' }>;
  /** The sessions another till took over, from `takenOverSessions`. */
  takenOver?: readonly TakenOverSession[];
  /** A register's name for a `takenOver` card. Without one the card says "A register"; the id is never shown. */
  registerName?: (registerId: string) => string | undefined;
  /** Marks a `takenOver` entry's sales as handled. A rejection shows on the card, and the button can be pressed again. */
  onTakenOverHandled?: (entry: TakenOverSession) => Promise<void>;
}) {
  const t = useT();
  const locale = useIntlLocale();
  const formatDate = formatDateProp ?? ((iso: string) => defaultFormatDate(iso, locale));
  const formatMoney = useFormatMoney();
  const discountsAreTaxedRows = useOptionalConnector()?.discountsAreTaxedRows === true;
  const hintId = useId();
  const retrying = useRef(new Set<string>());
  const [retryingIds, setRetryingIds] = useState(new Set<string>());
  /** Each row's Reopen: in flight, the inexact refusal's amount to collect or to give back, or the reason it was refused (null: none given). */
  const reopening = useRef(new Set<string>());
  const [reopens, setReopens] = useState(new Map<string, { busy?: true; toCollectMinor?: number; toGiveBackMinor?: number; failed?: string | null }>());
  const setReopen = (id: string, state?: { busy?: true; toCollectMinor?: number; toGiveBackMinor?: number; failed?: string | null }) => setReopens((current) => {
    const next = new Map(current);
    if (state) next.set(id, state); else next.delete(id);
    return next;
  });
  async function reopen(order: PosOrder, options?: { withoutCoupons: true }) {
    if (!onReopen || reopening.current.has(order.id)) return;
    reopening.current.add(order.id);
    setReopen(order.id, { ...reopens.get(order.id), busy: true });
    try {
      await onReopen(order, options);
      setReopen(order.id);
    } catch (error) {
      const reason = (error as { reason?: unknown } | undefined)?.reason;
      const { toCollectMinor, toGiveBackMinor } = (error ?? {}) as { toCollectMinor?: unknown; toGiveBackMinor?: unknown };
      setReopen(order.id, reason === 'coupon_carry_inexact' && typeof toCollectMinor === 'number' ? { toCollectMinor, ...(typeof toGiveBackMinor === 'number' ? { toGiveBackMinor } : {}) }
        : { failed: typeof reason === 'string' ? reason : null });
    } finally {
      reopening.current.delete(order.id);
    }
  }
  // A reopened row the till holds again starts clean: an old refusal would stand in place of Reopen after the next discard.
  useEffect(() => {
    const stale = orders.filter(({ id, reopenedAt }) => reopenedAt !== undefined && heldSaleIds?.includes(id) && reopens.has(id) && !reopens.get(id)!.busy);
    if (stale.length > 0) setReopens((current) => new Map([...current].filter(([id]) => !stale.some((order) => order.id === id))));
  }, [orders, heldSaleIds, reopens]);
  /** Each row's Cancel order on store (#1101): in flight, or the last press got no answer from the store. */
  const cancelling = useRef(new Set<string>());
  const [cancels, setCancels] = useState(new Map<string, 'busy' | 'failed'>());
  const [askingCancel, setAskingCancel] = useState<PosOrder | null>(null);
  const setCancel = (id: string, state?: 'busy' | 'failed') => setCancels((current) => {
    const next = new Map(current);
    if (state) next.set(id, state); else next.delete(id);
    return next;
  });
  async function cancelOnStore(order: PosOrder) {
    if (!onCancelOnStore || cancelling.current.has(order.id)) return;
    cancelling.current.add(order.id);
    setCancel(order.id, 'busy');
    try {
      const outcome = await onCancelOnStore(order);
      setCancel(order.id, outcome.kind === 'retry' ? 'failed' : undefined);
    } catch {
      setCancel(order.id, 'failed');
    } finally {
      cancelling.current.delete(order.id);
    }
  }
  /** Each row's Pay the rest on store (#1101 slice 3): in flight, the last press got no answer from the store, or the store
   * answered that the order is not completed there yet (`not_completed`). */
  const paying = useRef(new Set<string>());
  const [pays, setPays] = useState(new Map<string, 'busy' | 'failed' | 'unfinished'>());
  const [askingPay, setAskingPay] = useState<PosOrder | null>(null);
  const setPay = (id: string, state?: 'busy' | 'failed' | 'unfinished') => setPays((current) => {
    const next = new Map(current);
    if (state) next.set(id, state); else next.delete(id);
    return next;
  });
  async function payRestOnStore(order: PosOrder) {
    if (!onPayRestOnStore || paying.current.has(order.id)) return;
    paying.current.add(order.id);
    setPay(order.id, 'busy');
    try {
      const outcome = await onPayRestOnStore(order);
      setPay(order.id, outcome.kind !== 'retry' ? undefined : outcome.reason === 'not_completed' ? 'unfinished' : 'failed');
    } catch {
      setPay(order.id, 'failed');
    } finally {
      paying.current.delete(order.id);
    }
  }
  const reversing = useRef(new Set<string>());
  const [reverses, setReverses] = useState(new Map<string, 'busy' | 'failed'>());
  const [askingReverse, setAskingReverse] = useState<PosOrder | null>(null);
  async function reverseOnStore(order: PosOrder) {
    if (!onReverseOnStore || reversing.current.has(order.id)) return;
    reversing.current.add(order.id);
    setReverses((current) => new Map(current).set(order.id, 'busy'));
    let failed = false;
    try {
      failed = (await onReverseOnStore(order)).kind === 'retry';
    } catch { failed = true; } finally {
      reversing.current.delete(order.id);
      setReverses((current) => {
        const next = new Map(current);
        if (failed) next.set(order.id, 'failed'); else next.delete(order.id);
        return next;
      });
    }
  }
  const inOpenSession = (order: PosOrder) => openSessionId !== undefined && tillPayments(order.payments).every((payment) => payBackSessionOf(payment, order, openSessionId) === openSessionId);
  const [expanded, setExpanded] = useState(new Set<string>());
  useEffect(() => {
    for (const id of retrying.current) {
      if (!orders.some((order) => order.id === id && order.syncStatus === 'rejected')) retrying.current.delete(id);
    }
    setRetryingIds(new Set(retrying.current));
  }, [orders]);
  const shown = (history ?? []).filter((row) => row.clientOrderId === undefined || !orders.some((order) => order.id === row.clientOrderId));
  const recent = shown.length === 0 ? orders : [...orders, ...shown].sort((a, b) => {
    const aTime = Date.parse('placedAt' in a ? a.placedAt : a.createdAt);
    const bTime = Date.parse('placedAt' in b ? b.placedAt : b.createdAt);
    if (Number.isNaN(aTime)) return Number.isNaN(bTime) ? 0 : 1;
    if (Number.isNaN(bTime)) return -1;
    return bTime - aTime;
  });
  return <ScrollView className="flex-1 bg-background p-4">
    {[{ id: 'attention', label: t('orders.needs_attention'), orders: needsAttention(orders, { stuckCommandIds: stuck?.commandIds, discountsAreTaxedRows }) }, { id: 'recent', label: t('orders.recent'), orders: recent }].filter((section) => section.id === 'recent' || section.orders.length > 0 || takenOver.length > 0).map((section, sectionIndex) => (
      <View key={section.id} className="mb-6 gap-3">
        <Text accessibilityRole="header" className="text-xl font-semibold text-foreground">{section.label}</Text>
        {section.id === 'attention' ? <TakenOverEntries entries={takenOver} registerName={registerName} onHandled={onTakenOverHandled} formatDate={formatDate} /> : null}
        {section.id === 'recent' && orders.length === 0 && shown.length === 0 ? (historyLoading ?
          <View testID="orders-loading" accessibilityLabel={t('orders.loading')} aria-busy className="gap-3">
            {Array.from({ length: SYNCING_SKELETON_ROWS }, (_, index) => <View key={index} testID="orders-loading-row" className="gap-1 rounded-md border border-border bg-card p-3">
              <Skeleton shape="line" className="w-1/2" />
              <Skeleton shape="line" className="w-3/4" />
            </View>)}
          </View> : <Text testID="orders-empty" className="text-muted-foreground">{t('orders.empty')}</Text>) : null}
        {section.orders.map((order) => {
          if ('placedAt' in order) {
            const row = order;
            const parts = refunds && refundPartsOf(refunds, row.id);
            const owedMinor = parts?.owed.reduce((sum, part) => sum + part.amountMinor, 0) ?? 0;
            return <View key={`history:${row.id}`} testID={`history-row-${row.id}`} className="gap-1 rounded-md border border-border bg-card p-3">
              <Text className="text-foreground">{t('orders.row_title', { reference: row.reference, items: t('pos_cart.items_count', { count: row.itemCount }) })}</Text>
              <Text className="text-muted-foreground">{t('orders.row_summary', { date: formatDate(row.placedAt), total: formatMoney({ amount: row.totalMinor, currency: row.currency }), status: row.stateLabel })}</Text>
              {owedMinor > 0 ? <Text testID={`history-refund-owed-${row.id}`} className="text-sm text-muted-foreground">
                {t('orders.refund_owed_amount', { amount: formatMoney({ amount: owedMinor, currency: row.currency }) })}</Text> : null}
              {parts?.unconfirmedMinor ? <Text testID={`history-refund-unconfirmed-${row.id}`} className="text-sm text-muted-foreground">
                {t('orders.refund_not_confirmed_amount', { amount: formatMoney({ amount: parts.unconfirmedMinor, currency: row.currency }) })}</Text> : null}
              {onOpen ? <Pressable accessibilityRole="button" accessibilityLabel={t('orders.open_order_label', { reference: row.reference })}
                testID={`history-open-${row.id}`} onPress={() => onOpen(row)}
                className="rounded-md border border-border px-4 py-2">
                <Text className="text-center font-semibold text-foreground">{t('common.open')}</Text>
              </Pressable> : null}
            </View>;
          }
          const count = order.lines.reduce((sum, line) => sum + line.quantity, 0);
          const paidBack = order.payments.some((leg) => (leg.paidBackMinor ?? 0) > 0);
          const refundDueMinor = paidBack ? terminalRefundOwedMinor(order) : refundDueOf(order);
          const owedOn = paymentMethods ? order.payments.filter((leg) => leg.paidBackKind === 'terminal_refund_owed' && (leg.paidBackMinor ?? 0) > 0) : [];
          const titles = owedOn.map((leg) => payBackDescriptor(paymentMethods!, leg)?.title?.trim());
          const owedMethod = titles.includes(undefined) ? [...new Set(titles.map((title, index) => title || (owedOn[index].methodId ?? owedOn[index].method)))].join(', ') : undefined;
          const key = `${section.id}:${order.id}`;
          const isExpanded = expanded.has(key);
          const parts = isExpanded && refunds && order.serverRefs?.orderId ? refundPartsOf(refunds, order.serverRefs.orderId) : undefined;
          const owedMinor = parts?.owed.reduce((sum, part) => sum + part.amountMinor, 0) ?? 0;
          const attention = section.id === 'attention';
          const reopenable = attention && !!onReopen && order.syncStatus === 'rejected' && REOPENABLE_CODES.includes(order.error?.code ?? '')
            && order.storeOrderId === undefined && (order.reopenedAt === undefined || (heldSaleIds !== undefined && !heldSaleIds.includes(order.id)));
          const reopenState = reopens.get(order.id);
          const cancelOffered = attention && !!onCancelOnStore && canCancelOnStore(order);
          const cancelState = cancels.get(order.id);
          const finishing = order.storeSettlement?.kind === 'cancel' && order.storeSettlement.state === 'sending';
          // #1101: with the cancel wired, an unpaid order left on the store is cancelled rather than resent, except a stock refusal.
          const left = storeOrderLeft(order);
          const payable = attention && !!onPayRestOnStore && canPayRestOnStore(order);
          const payState = pays.get(order.id);
          const finishingPay = order.storeSettlement?.kind === 'pay' && order.storeSettlement.state === 'sending';
          // #1101 slice 3: with the pay wired, a part-paid order left on the store has its rest recorded, never resent.
          const reverseOffered = attention && !!onReverseOnStore && canReverseOnStore(order);
          const closedSession = (cancelOffered || reverseOffered) && !inOpenSession(order);
          const cancellable = cancelOffered && !closedSession, reversible = reverseOffered && !closedSession;
          const reverseState = reverses.get(order.id), finishingReverse = order.storeSettlement?.kind === 'reverse' && order.storeSettlement.state === 'sending';
          const retryKind: 'retry' | 'try_payment_again' | undefined = (onPayRestOnStore || onReverseOnStore) && left && left.recordedMinor > 0 ? undefined : onCancelOnStore && left?.recordedMinor === 0 ? order.error?.code === 'insufficient_stock' ? 'try_payment_again' : undefined : 'retry';
          // Retry is offered only for an order the outbox resends (isRequeueableOrder); the notices name it only when drawn.
          const retryDrawn = attention && isRequeueableOrder(order) && !!retryKind;
          return (
          <View key={order.id} className="gap-1 rounded-md border border-border bg-card p-3">
            {/* RN-web drops accessibilityHint; aria-describedby carries it on web. */}
            <Text id={`${hintId}-${sectionIndex}-${order.id}`} className="hidden">{t('orders.row_hint')}</Text>
            <Pressable accessibilityRole="button" aria-expanded={isExpanded} aria-describedby={`${hintId}-${sectionIndex}-${order.id}`}
              accessibilityHint={t('orders.row_hint')} testID={`order-row-${order.id}`} className="gap-1"
              onPress={() => setExpanded((current) => {
                const next = new Set(current);
                if (next.has(key)) next.delete(key); else next.add(key);
                return next;
              })}>
              <Text className="text-foreground">{t('orders.row_title', { reference: orderReference(order), items: t('pos_cart.items_count', { count }) })}</Text>
              <Text className="text-muted-foreground">{t('orders.row_summary', { date: formatDate(order.createdAt), total: formatMoney({ amount: order.totalMinor, currency: order.currency }), status: captureNotPaid(order) ? t('orders.synced_not_paid') : t(STATUS_KEYS[order.syncStatus]) })}</Text>
            </Pressable>
            {onOpen ? <Pressable accessibilityRole="button" accessibilityLabel={t('orders.open_order_label', { reference: orderReference(order) })}
              testID={`order-open-${order.id}`} onPress={() => onOpen(order)}
              className="rounded-md border border-border px-4 py-2">
              <Text className="text-center font-semibold text-foreground">{t('common.open')}</Text>
            </Pressable> : null}
            {isExpanded ? <View testID={`order-detail-${order.id}`} className="mt-1 gap-1 border-t border-border pt-2">
              {order.lines.map((line) => <Text key={line.id} className="text-foreground">{t('orders.detail_line', { quantity: line.quantity, name: line.name })}</Text>)}
              {order.payments.map((payment) => {
                const method = t(payment.method === 'cash' ? 'common.cash' : 'pos_cart.card_terminal');
                const amount = formatMoney({ amount: payment.amountMinor, currency: order.currency });
                return <Text key={payment.id} className="text-muted-foreground">
                  {payment.reference ? t('orders.payment_line_reference', { method, amount, reference: payment.reference }) : t('orders.payment_line', { method, amount })}
                </Text>;
              })}
              {refundDueMinor > 0 ? <Text testID={`order-refund-${paidBack ? 'owed' : 'due'}-${order.id}`} className="text-foreground">
                {t(owedMethod ? 'orders.refund_owed_method' : paidBack ? 'orders.refund_owed_amount' : 'orders.refund_due_amount', { amount: formatMoney({ amount: refundDueMinor, currency: order.currency }), ...(owedMethod ? { method: owedMethod } : {}) })}</Text> : null}
              {owedMinor > 0 ? <Text testID={`order-refund-parts-owed-${order.id}`} className="text-foreground">
                {t('orders.refund_owed_amount', { amount: formatMoney({ amount: owedMinor, currency: order.currency }) })}</Text> : null}
              {parts?.unconfirmedMinor ? <Text testID={`order-refund-parts-unconfirmed-${order.id}`} className="text-foreground">
                {t('orders.refund_not_confirmed_amount', { amount: formatMoney({ amount: parts.unconfirmedMinor, currency: order.currency }) })}</Text> : null}
              {order.note ? <Text testID={`order-note-${order.id}`} className="text-foreground">{t('orders.customer_note_line', { note: order.note })}</Text> : null}
            </View> : null}
            <OrderSyncNotices order={order} stuck={stuck} retryLabel={!retryDrawn ? null : retryKind === 'retry' ? undefined : t('orders.try_payment_again')}>
            {retryDrawn
              ? <Pressable accessibilityRole="button" disabled={retryingIds.has(order.id)} onPress={async () => {
                if (retrying.current.has(order.id)) return;
                retrying.current.add(order.id);
                setRetryingIds(new Set(retrying.current));
                if (await onRetry([order.id]) === 0) {
                  retrying.current.delete(order.id);
                  setRetryingIds(new Set(retrying.current));
                }
              }} className="rounded-md bg-primary px-4 py-2">
                <Text className="text-center font-semibold text-primary-foreground">{t(retryKind === 'retry' ? 'common.retry' : 'orders.try_payment_again')}</Text>
              </Pressable> : null}
            {closedSession ? <Text className="text-muted-foreground">{t('orders.closed_session_notice')}</Text> : null}
            {cancellable ? <Pressable accessibilityRole="button" testID={`order-${order.id}-cancel-on-store`} disabled={cancelState === 'busy'}
              onPress={() => {
                if (cancelling.current.has(order.id)) return;
                if (finishing) void cancelOnStore(order); else setAskingCancel(order);
              }} className="rounded-md border border-border px-4 py-2">
              <Text className="text-center font-semibold text-foreground">
                {t(cancelState === 'busy' ? 'orders.cancelling_on_store' : finishing ? 'orders.finish_cancelling' : 'orders.cancel_on_store')}
              </Text>
            </Pressable> : null}
            {cancellable && cancelState === 'failed' ? <Text testID={`order-${order.id}-cancel-on-store-error`} className="text-muted-foreground">
              {t('orders.store_unreachable')}</Text> : null}
            {payable ? <Pressable accessibilityRole="button" testID={`order-${order.id}-pay-rest-on-store`} disabled={payState === 'busy'}
              onPress={() => {
                if (paying.current.has(order.id)) return;
                if (finishingPay) void payRestOnStore(order); else setAskingPay(order);
              }} className="rounded-md bg-primary px-4 py-2">
              <Text className="text-center font-semibold text-primary-foreground">
                {t(payState === 'busy' ? 'orders.recording_on_store' : finishingPay ? 'orders.finish_recording' : 'orders.pay_rest_on_store')}
              </Text>
            </Pressable> : null}
            {payable && (payState === 'failed' || payState === 'unfinished') ? <Text testID={`order-${order.id}-pay-rest-on-store-error`} className="text-muted-foreground">
              {t(payState === 'unfinished' ? 'orders.store_unfinished' : 'orders.store_unreachable')}</Text> : null}
            {reversible ? <Pressable accessibilityRole="button" testID={`order-${order.id}-reverse-on-store`} disabled={reverseState === 'busy'}
              onPress={() => { if (finishingReverse) void reverseOnStore(order); else setAskingReverse(order); }} className="rounded-md border border-border px-4 py-2">
              <Text className="text-center font-semibold text-foreground">{t(reverseState === 'busy' ? 'orders.cancelling_on_store' : finishingReverse ? 'orders.finish_cancelling' : 'orders.give_back_and_cancel')}</Text>
            </Pressable> : null}
            {reversible && reverseState === 'failed' ? <Text testID={`order-${order.id}-reverse-on-store-error`} className="text-muted-foreground">{t('orders.store_unreachable')}</Text> : null}
            {/* Reopen needs a reopenable code, which Retry never resends (NOT_REQUEUEABLE), so the two never show together. */}
            {attention && order.reopenedAt !== undefined && !reopenable ? <>
              <Text testID={`order-${order.id}-reopened`} className="text-muted-foreground">{t('orders.reopened_parked')}</Text>
              {onResume ? <Pressable accessibilityRole="button" accessibilityLabel={t('orders.resume_order_label', { reference: orderReference(order) })}
                testID={`order-${order.id}-resume`} onPress={() => onResume(order)} className="rounded-md bg-primary px-4 py-2">
                <Text className="text-center font-semibold text-primary-foreground">{t('parked_sales.resume')}</Text>
              </Pressable> : null}
            </> : null}
            {reopenable && reopenState?.failed !== undefined ? <Text testID={`order-${order.id}-reopen-error`} className="text-muted-foreground">
              {t((reopenState.failed && REOPEN_REFUSAL_KEYS.get(reopenState.failed)) || 'orders.reopen_refused')}
            </Text> : null}
            {/* A sale open in the cart can be reopened once it leaves the cart, so its button stays beside the sentence. */}
            {reopenable && (reopenState?.failed === undefined || reopenState.failed === 'open_in_cart') ? <>
              <Pressable accessibilityRole="button" accessibilityLabel={t('orders.reopen_order_label', { reference: orderReference(order) })} testID={`order-${order.id}-reopen`}
                disabled={reopenState?.busy} onPress={() => reopen(order)} className="rounded-md bg-primary px-4 py-2">
                <Text className="text-center font-semibold text-primary-foreground">{t('orders.reopen')}</Text>
              </Pressable>
              {/* The inexact carry's choice is offered, never taken (desk 2026-11-21): its amount is the refusal's toGiveBackMinor, else its toCollectMinor. */}
              {reopenState?.toCollectMinor !== undefined ? <Pressable accessibilityRole="button" testID={`order-${order.id}-reopen-without-coupon`}
                disabled={reopenState.busy} onPress={() => reopen(order, { withoutCoupons: true })} className="rounded-md border border-border px-4 py-2">
                <Text className="text-center font-semibold text-foreground">
                  {reopenState.toGiveBackMinor ? t('orders.reopen_without_coupon_give_back', { amount: formatMoney({ amount: reopenState.toGiveBackMinor, currency: order.currency }) })
                    : t('orders.reopen_without_coupon', { amount: formatMoney({ amount: reopenState.toCollectMinor, currency: order.currency }) })}
                </Text>
              </Pressable> : null}
            </> : null}
            </OrderSyncNotices>
          </View>
          );
        })}
      </View>
    ))}
    {askingCancel && inOpenSession(askingCancel) ? ((reference) => <ConfirmDialog testID={`order-${askingCancel.id}-cancel-on-store-dialog`} tone="destructive" open
      onOpenChange={(open) => { if (!open) setAskingCancel(null); }} title={t('orders.cancel_dialog_title', { reference })}
      description={t('orders.cancel_dialog_description', { reference })}
      cancelLabel={t('orders.keep_order')} confirmLabel={t('orders.cancel_on_store')}
      onConfirm={() => { setAskingCancel(null); void cancelOnStore(askingCancel); }} />)(storeOrderLeft(askingCancel)?.reference ?? orderReference(askingCancel)) : null}
    {askingPay ? ((reference, legs, stored) => <ConfirmDialog testID={`order-${askingPay.id}-pay-rest-on-store-dialog`} tone="default" open
      onOpenChange={(open) => { if (!open) setAskingPay(null); }} title={t('orders.pay_dialog_title', { reference })}
      description={[...legs.filter((_leg, index) => !(stored?.kind === 'pay' && stored.payments?.length === legs.length && stored.payments[index].done))
        .map((leg) => t('orders.pay_dialog_leg_taken', { method: t(leg.method === 'cash' ? 'common.cash' : 'pos_cart.card_terminal'), amount: formatMoney({ amount: leg.amountMinor, currency: askingPay.currency }) })),
        t('orders.no_money_taken'), onReverseOnStore && canReverseOnStore(askingPay) && inOpenSession(askingPay) ? t('orders.give_back_instead') : t('orders.give_back_not_recorded')].join('\n')}
      cancelLabel={t('orders.keep_as_is')} confirmLabel={t('orders.record_on_store')}
      onConfirm={() => { setAskingPay(null); void payRestOnStore(askingPay); }} />)(storeOrderLeft(askingPay)?.reference ?? orderReference(askingPay),
      // Only the legs still to record: the stored pay is index-aligned with them when the lengths match, as the outbox reuses it.
      unrecordedLegs(askingPay), askingPay.storeSettlement) : null}
    {askingReverse && inOpenSession(askingReverse) ? <ConfirmDialog testID={`order-${askingReverse.id}-reverse-on-store-dialog`} tone="destructive" open
      onOpenChange={(open) => { if (!open) setAskingReverse(null); }} title={t('orders.reverse_dialog_title', { reference: storeOrderLeft(askingReverse)?.reference ?? orderReference(askingReverse) })}
      description={[...askingReverse.payments.map((leg) => `${t(leg.method === 'cash' ? 'orders.leg_hand_back_cash' : 'orders.leg_hand_back_card',
        { amount: formatMoney({ amount: leg.amountMinor, currency: askingReverse.currency }) })}.`),
        t('orders.reverse_dialog_stops'), t('orders.reverse_dialog_hand_back')].join('\n')}
      cancelLabel={t('orders.keep_order')} confirmLabel={t('orders.give_back_and_cancel')} onConfirm={() => { setAskingReverse(null); void reverseOnStore(askingReverse); }} /> : null}
    {footer}
  </ScrollView>;
}
