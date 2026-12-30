import { Fragment, useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { Keyboard, Pressable, ScrollView, Text as PlainText, View } from 'react-native';
import { formatQuantity, quantityUnits, roundRatio, useFormatMoney, useMoneyFormat, useOptionalConnector, type MoneyFormat, type OrderRefundPayload, type StoreOrderCharge, type StoreOrderLine } from '@tallyui/core';
import { priceRefund, refundableLines, refundSelectionKey, refundTaxOf, type EarlierRefund, type PosRefundTax, type RefundableOrderLine, type RefundQuote, type RefundSelection, type UnroundedRefundBasis } from '@tallyui/pos';
import { useT } from '../i18n';
import { monotonicNow } from '../lib/clock';
import { errorText } from '../lib/error-text';
import { ignoreHeldEnterProps } from '../lib/held-enter';
import { moneyInputText } from '../lib/money-input';
import { useIsPhone } from '../lib/use-is-phone';
import { limitPrice } from '../sale/entry-limits';
import { closeOpenKeypad } from '../sale/line-popover';
import { parsePrice } from '../sale/price-form';
import { QuantityKeypad } from '../sale/quantity-keypad';
import { saleErrorText } from '../sale/sale-error-text';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../ui/alert-dialog';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Text } from '../ui/text';
import { Textarea } from '../ui/textarea';

// Ignore the second press of a double click for 500 ms after the confirmation opens.
const CONFIRM_PRESS_GUARD_MS = 500;

const LINE_COLUMNS = {
  product: 'min-w-0 flex-[3]',
  price: 'min-w-24 flex-1',
  qty: 'min-w-10 flex-1',
  refundQty: 'min-w-28 flex-1',
  refundAmount: 'min-w-24 flex-1',
  restock: 'min-w-16 flex-1',
};
const LINE_CAPTION = 'text-xs font-medium uppercase tracking-wide text-muted-foreground';
const HIDDEN_LABEL = { position: 'absolute', width: 1, height: 1, overflow: 'hidden' } as const;

/** What the form hands back: the order.refund payload minus the ids, session and clock the caller adds. */
export type RefundFormValue = Pick<OrderRefundPayload,
  'cashRoundingMinor' |
  'lines' | 'shippingMinor' | 'adjustmentMinor' | 'totalMinor' | 'destination' | 'reason'>;

export interface RefundFormProps {
  /** The order's lines; a StoreOrderLine fits, and its taxLines give the refund's tax by rate (ADR-097). */
  lines: ReadonlyArray<RefundableOrderLine & Pick<StoreOrderLine, 'taxLines'> & { name: string }>;
  /** Earlier refunds by order line id. With unroundedBasis, include totalMinor (amount refunded in minor units, either sign) on every earlier line to cap shares at each line's remaining paid amount before any excess spills across the selection. */
  refunds: readonly EarlierRefund[];
  currency: string;
  /** The order number the store shows, for the confirmation. */
  orderReference: string;
  /** The order total with tax. */
  orderTotalMinor: number;
  /** Money already refunded on the order, positive; default 0. */
  refundedMinor?: number;
  /** Shipping still refundable, with tax; 0 or absent hides the shipping field. */
  refundableShippingMinor?: number;
  /** The order's shipping lines; with them a shipping refund records its tax by rate (ADR-097). */
  shippingLines?: ReadonlyArray<Pick<StoreOrderCharge, 'totalMinor' | 'taxMinor' | 'taxLines'>>;
  /** The order's own per-rate rows (StoreOrder.taxLines); a single-rate order gives a line with no rows that rate (ADR-097). */
  orderTaxLines?: ReadonlyArray<{ code?: string; ratePpm: number }>;
  /**
   * The store's unrounded line values (UnroundedRefundBasis, #2495): with it the lines are priced under the floor of their unrounded value
   * and the refund that returns the last unit takes what is left of what was paid; refundTaxOf gets the same basis. A basis priceRefund
   * refuses (an id not on the order, a malformed figure, a gross more than one minor unit per unit from the line's paid figure) refuses the form unless a matching ready quote prices it.
   * Set the basis's refundedMinor when earlier refunds on the order were priced any other way; without it a refund of units worth under one minor unit can return 0.
   * Set the basis's paidMinor to the order's line money when the store rounds the order total once rather than line by line.
   * Omit it and the form prices as before.
   */
  unroundedBasis?: UnroundedRefundBasis;
  /**
   * Take part quantities, such as 0.5 of a line of 2.5; default false. Pass true only for a store that books part quantities in a refund:
   * on WooCommerce `ServerCapabilities.decimalQuantity === 1`, read afresh, because with the store's setting off a part quantity is booked
   * as 0 while the money is paid. Without it, or with unroundedBasis, an order with a part quantity is refused.
   */
  partQuantities?: boolean;
  /** The order's cash rounding, signed (ADR-094): the sum of its entries, or a WooCommerce order's Rounding fee. The emptying refund returns it through adjustmentMinor in v1 or cashRoundingMinor in v2; default 0. */
  cashRoundingMinor?: number;
  /**
   * Own-payment-only mode (`originalMethod.only`): the emptying refund's remainder share, signed, in minor units, when the store prices
   * the last units at the money left (#2026). Added to the refund total the form shows and sends (`totalMinor`) on the refund that takes every
   * line's whole remaining quantity; never folded into `adjustmentMinor` or sent as `cashRoundingMinor`. Ignored outside only-mode and on
   * any other refund. A value that is not a safe integer refuses the form unless a matching ready quote prices it. Default 0.
   * When the share applies, `extra.tax` is absent, so the Z flags the refund's tax as partial (#2029).
   */
  remainderShareMinor?: number;
  /** The cash method's rounding increment (PaymentRounding.incrementMinor). A cash refund that is not a multiple of it shows a one-line notice; the refund itself is not rounded. */
  cashIncrementMinor?: number;
  /** The order.refund version the caller sends: 2 when ServerCapabilities.orderRefund >= 2 (ADR-080 amendment 4). With 2, the emptying refund hands the order's rounding back as cashRoundingMinor and adjustmentMinor stays goodwill; with 1 the rounding is folded into adjustmentMinor. */
  refundVersion?: 1 | 2;
  /**
   * The sale's payment method; omit for a cash sale, which always refunds in cash.
   * `only` (default false) means the order refunds to its own payment only, for example a store order refunded from the till.
   * The form shows that one destination with no cash option, sends `destination: 'original_method'`, never carries cash rounding,
   * and refuses to confirm when `available` is false.
   * An order with non-zero cashRoundingMinor is refused in this mode; a store's remainder share goes in remainderShareMinor instead. Render the form only once `only` is known: before that the cashier can pick cash.
   */
  originalMethod?: { title: string; available: boolean; only?: boolean };
  /** Each line's restock starting value; default true. */
  defaultRestock?: boolean;
  /** Show the Price column's unit price with tax (default) or without it. Pass the store's cart display setting. Refund amounts always include tax. */
  priceTax?: 'incl' | 'excl';
  /** Refunds are online only (ADR-080); false disables confirming. Default true. */
  online?: boolean;
  /** In 'dialog' the footer rule runs the full width of a host panel padded 24 px; inline it stays inside the form. */
  layout?: 'inline' | 'dialog';
  /** Defaults to 'auto'. A host showing the form in a narrow pane on a wide screen passes 'stacked'. */
  lineLayout?: 'auto' | 'table' | 'stacked';
  /** A refusal from the caller's last attempt, shown above the actions. */
  error?: string;
  /**
   * Called with the cashier's selection on mount and whenever its selectionKey changes: quantities, restock, shipping, adjustment,
   * the emptying refund's cash rounding or destination. Not called while the shipping or adjustment text does not parse
   * or a line asks for more than is left, for an order refused for its part quantities, or while a part quantity is chosen without partQuantities.
   * The caller prices the selection through the store and passes the result back as `quote` (#2736).
   */
  onSelectionChange?: (selection: RefundSelection) => void;
  /**
   * The store's refund quote for a selection from onSelectionChange (#2736). A `ready` quote whose selectionKey matches the current
   * selection and whose totalMinor is a safe integer replaces the form's figures: each line shows the quote line's netMinor + taxMinor,
   * the total and the sent `totalMinor` are the quote's totalMinor, and `extra.tax` is the quote's tax. Any other quote shows
   * priceRefund's figure marked Estimate and disables confirming; a matching `refused` quote shows its message and a matching `failed`
   * one offers Retry. With a quote the local "at most" check is skipped, and a ready quote whose lines are all stock-only confirms at 0.
   * A matching ready quote also lifts the local pricing refusals (a basis priceRefund refuses, a basis with a remainder share, missing sold
   * figures, a remainder share that is not a safe integer); a refused part quantity, the shipping cap, nothing chosen, a total not above 0, the reason, the
   * own-payment-only cash rounding refusal and the offline guard still apply.
   * Omit it and the form prices as before.
   */
  quote?: RefundQuote;
  /** Called by the Retry button a failed quote shows. */
  onRetry?: () => void;
  /** Called once per confirmation with the payload and the refund's tax by rate (ADR-097), which the caller passes to submitOrderRefund and which never joins the payload; the form stays busy until a returned promise settles. */
  onConfirm: (refund: RefundFormValue, extra: { tax?: PosRefundTax }) => void | Promise<unknown>;
  onCancel: () => void;
}

/** `storedMinor` is the most the amount can really be; ten times it raises limitPrice's limit. */
function parseAmount(text: string, currency: string, storedMinor: number, signed = false, format?: MoneyFormat): number | string {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const negative = signed && trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const parsed = limitPrice(parsePrice(unsigned, currency, format), unsigned, currency, storedMinor, format);
  return negative && typeof parsed === 'number' && parsed !== 0 ? -parsed : parsed;
}

/** Ports WCPOS v2 form.tsx, monorepo main 5ac185b0e; the till never prices lines itself (priceRefund). */
export function RefundForm({
  online = true, layout = 'inline', lineLayout = 'auto', refundVersion = 1,
  error, onSelectionChange, onRetry, onConfirm, onCancel, ...orderNow
}: RefundFormProps): JSX.Element {
  const t = useT();
  const isPhone = useIsPhone();
  const stacked = lineLayout === 'auto' ? isPhone : lineLayout === 'stacked';
  const formatMoney = useFormatMoney();
  const format = useMoneyFormat();
  const lineTotalsShrinkOnReturn = useOptionalConnector()?.lineTotalsShrinkOnReturn === true;
  // What the cashier typed or stepped to, whatever is left: a number above the limit stays and blocks the refund.
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  // onRefused brings only the message, so the number a keypad was refused waits here.
  const refusedQuantity = useRef(0);
  // The keypad's own refusal (a number too large to be a count) per line, until a quantity is accepted.
  const [keypadErrors, setKeypadErrors] = useState<Record<string, string>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>({});
  const [shippingText, setShippingText] = useState('');
  const [adjustmentText, setAdjustmentText] = useState('');
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<'original_method' | 'cash' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const confirmShownAt = useRef(0);
  // What the cashier agreed to: the refund on the screen when the refund button was pressed, and the confirm step's text for it.
  const [agreed, setAgreed] = useState<{ selectionKey?: string; totalMinor?: number; unnamedMinor?: number; unsettledMinor?: number;
    currency: string; orderReference: string; text: string; warnings: Array<{ testID: string; text: string }> }>();
  // The confirm step closed because the refund was no longer the agreed one; until the next edit or press.
  const [moved, setMoved] = useState(false);
  // The order and quote as the refund being sent was priced on: its own arrival in the props must not change what is shown for it.
  const [sending, setSending] = useState<typeof orderNow | null>(null);
  const busy = sending !== null;
  const {
    lines, refunds, currency, orderReference, orderTotalMinor, refundedMinor = 0, refundableShippingMinor = 0, shippingLines, orderTaxLines,
    unroundedBasis, partQuantities, cashRoundingMinor = 0, remainderShareMinor = 0, cashIncrementMinor, originalMethod, defaultRestock = true, priceTax = 'incl', quote,
  } = sending ?? orderNow;
  const busyRef = useRef(false);
  const [thrown, setThrown] = useState('');
  const fmt = (amount: number) => formatMoney({ amount, currency }) ?? '';
  const plain = (amount: number) => moneyInputText(amount, currency, format);
  const quantityText = (quantity: number) => formatQuantity(quantity, format?.decimalSeparator || '.');
  // A basis takes whole quantities only.
  const takesParts = partQuantities === true && unroundedBasis === undefined;
  // The order cannot be refunded here: its lines are read for display, and nothing is priced or reported.
  const partLine = takesParts ? undefined : lines.find((line) => !Number.isInteger(line.quantity)
    || refunds.some((refund) => refund.lines.some(({ orderLineId, quantity }) => orderLineId === line.id && !Number.isInteger(quantity))));
  const quantityOptions = { partQuantities: takesParts || partLine !== undefined };
  const available = refundableLines(lines, refunds, quantityOptions);
  // A part quantity chosen before partQuantities was turned off.
  const notWhole = takesParts ? undefined : lines.find(({ id }) => !Number.isInteger(quantities[id] ?? 0));
  const overLimit = available.find(({ orderLineId, refundableQuantity }) => (quantities[orderLineId] ?? 0) > refundableQuantity);
  const blocked = partLine !== undefined || notWhole !== undefined || overLimit !== undefined;
  const refused = (chosen: number, left: number) => partLine !== undefined || chosen > left || (!takesParts && !Number.isInteger(chosen));
  const request = available.map(({ orderLineId, refundableQuantity }) => ({
    orderLineId,
    quantity: refused(quantities[orderLineId] ?? 0, refundableQuantity) ? 0 : quantities[orderLineId] ?? 0,
    restock: restock[orderLineId] ?? defaultRestock,
  })).filter(({ quantity }) => quantity > 0);
  const missingSoldFigures = lineTotalsShrinkOnReturn && request.find(({ orderLineId, quantity }) => {
    const index = lines.findIndex((line) => line.id === orderLineId);
    const line = lines[index];
    return (line.soldTotalMinor === undefined || line.soldTaxMinor === undefined)
      && (quantity < line.quantity || available[index].refundedQuantity > 0);
  });
  // priceRefund takes no basis for an order with an item handed back in the same sale (#3440).
  const returnedLine = lines.find(({ quantity }) => quantity < 0);
  let basisRefused = false;
  let priced: ReturnType<typeof priceRefund>;
  if (unroundedBasis === undefined || partLine) {
    priced = priceRefund(lines, refunds, request, undefined, quantityOptions);
  } else {
    try {
      priced = priceRefund(lines, refunds, request, unroundedBasis, quantityOptions);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      basisRefused = true;
      priced = priceRefund(lines, refunds, request, undefined, quantityOptions);
    }
  }
  const emptiesLines = !blocked && priced.lines.length > 0 && available.every(({ orderLineId, refundableQuantity }) => (request.find((line) => line.orderLineId === orderLineId)?.quantity ?? 0) === refundableQuantity);
  const ownPaymentOnly = originalMethod?.only === true;
  const roundingShareMinor = emptiesLines && !ownPaymentOnly ? cashRoundingMinor : 0;
  const remainderMinor = emptiesLines && ownPaymentOnly && Number.isSafeInteger(remainderShareMinor) ? remainderShareMinor : 0;
  const shippingMinor = refundableShippingMinor > 0 ? parseAmount(shippingText, currency, refundableShippingMinor, false, format) : 0;
  const adjustmentMinor = parseAmount(adjustmentText, currency, orderTotalMinor, true, format);
  const uncappedTotalMinor = !blocked && typeof shippingMinor === 'number' && typeof adjustmentMinor === 'number'
    ? priced.totalMinor + shippingMinor + adjustmentMinor + roundingShareMinor + remainderMinor : undefined;
  const remaining = orderTotalMinor - refundedMinor;
  // The order total is what the store holds; line figures rounded to the currency can add to a minor unit more per line (#2331).
  const totalMinor = typeof uncappedTotalMinor === 'number' && emptiesLines && shippingMinor === refundableShippingMinor && adjustmentMinor === 0
    && roundingShareMinor === 0 && remainderMinor === 0
    && uncappedTotalMinor > remaining && uncappedTotalMinor - remaining <= priced.lines.length
    ? remaining : uncappedTotalMinor;
  const destination = ownPaymentOnly ? 'original_method' : originalMethod?.available ? (picked ?? 'original_method') : 'cash';
  const selectionFields = !blocked && typeof shippingMinor === 'number' && typeof adjustmentMinor === 'number'
    ? { lines: request, shippingMinor, adjustmentMinor, cashRoundingMinor: roundingShareMinor, destination } : undefined;
  const selection: RefundSelection | undefined = selectionFields && { selectionKey: refundSelectionKey(selectionFields), ...selectionFields };
  const selectionKey = selection?.selectionKey;
  const selectionChange = useRef({ selection, onSelectionChange });
  selectionChange.current = { selection, onSelectionChange };
  useEffect(() => {
    const { selection: current, onSelectionChange: notify } = selectionChange.current;
    if (current) notify?.(current);
  }, [selectionKey]);
  const matching = quote !== undefined && selectionKey !== undefined && quote.selectionKey === selectionKey ? quote : undefined;
  const ready = matching?.status === 'ready' && Number.isSafeInteger(matching.totalMinor) ? matching : undefined;
  const estimate = quote !== undefined && ready === undefined;
  const stockOnly = ready !== undefined && ready.totalMinor === 0 && ready.lines !== undefined && ready.lines.length > 0
    && ready.lines.every((line) => line.stockOnly);
  // Money the store's records do not explain; the confirm step names it. A figure that is not a whole amount above 0 says nothing.
  const told = (minor?: number) => !stockOnly && minor !== undefined && Number.isSafeInteger(minor) && minor > 0 ? minor : undefined;
  const unnamedMinor = told(ready?.unnamedRefundedMinor), unsettledMinor = told(ready?.unsettledDeductionMinor);
  const shownTotalMinor = ready !== undefined ? ready.totalMinor as number : totalMinor;
  const cashStep = destination === 'cash' && Number.isInteger(cashIncrementMinor) && cashIncrementMinor! > 1 && typeof shownTotalMinor === 'number' && shownTotalMinor > 0 && shownTotalMinor % cashIncrementMinor! !== 0;
  // #2744: with a matching ready quote the store is the pricer, so the local pricer's own refusals give way to its figure.
  const refusal = (localPricing: boolean) => partLine ? t('refund_form.invalid_part_quantity', { name: partLine.name })
    : notWhole ? t('refund_form.whole_quantity', { name: notWhole.name })
    : overLimit ? t('refund_form.invalid_quantity', { left: quantityText(overLimit.refundableQuantity), name: lines.find((line) => line.id === overLimit.orderLineId)!.name })
    : localPricing && basisRefused && returnedLine ? t('refund_form.invalid_returned', { name: returnedLine.name })
    : localPricing && basisRefused ? t('refund_form.invalid_basis')
    : localPricing && unroundedBasis !== undefined && remainderMinor !== 0 ? t('refund_form.invalid_basis')
    : ownPaymentOnly && cashRoundingMinor !== 0 ? t('refund_form.invalid_cash_rounding')
    : localPricing && ownPaymentOnly && !Number.isSafeInteger(remainderShareMinor) ? t('refund_form.invalid_remainder')
    : typeof shippingMinor === 'string' ? saleErrorText(t, shippingMinor)
    : typeof adjustmentMinor === 'string' ? saleErrorText(t, adjustmentMinor)
    : localPricing && missingSoldFigures ? t('refund_form.invalid_update_plugin', { name: lines.find((line) => line.id === missingSoldFigures.orderLineId)!.name })
    : shippingMinor > refundableShippingMinor ? t('refund_form.invalid_shipping_max', { amount: fmt(refundableShippingMinor) })
    : priced.lines.length === 0 && shippingMinor === 0 && adjustmentMinor === 0 ? t('refund_form.invalid_nothing')
    : !stockOnly && (localPricing || ready !== undefined) && shownTotalMinor! <= 0 ? t('refund_form.invalid_not_positive')
    : quote === undefined && totalMinor! > orderTotalMinor - refundedMinor ? t('refund_form.invalid_too_much', { amount: fmt(orderTotalMinor - refundedMinor) })
    : reason.trim() === '' ? t('refund_form.invalid_reason') : null;
  const invalid = refusal(ready === undefined);
  const ownPaymentGone = ownPaymentOnly && !originalMethod!.available;
  const refundReady = !invalid && !ownPaymentGone && !estimate;
  const disabled = !refundReady || online === false || busy;
  const quoteEnded = matching?.status === 'refused' || matching?.status === 'failed';
  // The estimate shown while the store prices the refund is not judged, nor are the local refusals its figure may lift.
  const waiting = estimate && !quoteEnded;
  const unsendable = !!(waiting ? refusal(false) : invalid) || ownPaymentGone || quoteEnded;
  const sameOrder = agreed !== undefined && agreed.currency === currency && agreed.orderReference === orderReference;
  const changed = agreed !== undefined && (!sameOrder || agreed.selectionKey !== selectionKey || agreed.totalMinor !== shownTotalMinor
    || agreed.unnamedMinor !== unnamedMinor || agreed.unsettledMinor !== unsettledMinor);
  // Both amounts are named only when they are true and read differently: an estimate is not what the refund now is.
  const namesAmounts = sameOrder && !stockOnly && !estimate && agreed.totalMinor !== shownTotalMinor
    && fmt(agreed.totalMinor ?? 0) !== fmt(shownTotalMinor ?? 0);
  const closes = confirming && !busy && (unsendable || (changed && !waiting));
  // Closed before paint, also when a late press opens it; taken back, so a correction does not open it again.
  useLayoutEffect(() => {
    if (!closes) return;
    setConfirming(false);
    setMoved(!unsendable);
  }, [closes, unsendable]);
  const openConfirm = () => {
    Keyboard.dismiss();
    setMoved(false);
    // The keypad's number joins the refund first; the next press asks about the new amount.
    if (closeOpenKeypad()) return;
    confirmShownAt.current = monotonicNow();
    const warnings = [
      ...(unnamedMinor ? [{ testID: 'refund-confirm-unnamed', text: t('refund_form.unnamed_refunded', { amount: fmt(unnamedMinor) }) }] : []),
      ...(unsettledMinor ? [{ testID: 'refund-confirm-unsettled', text: t('refund_form.unsettled_deduction', { amount: fmt(unsettledMinor) }) }] : []),
    ];
    setAgreed({ selectionKey, totalMinor: shownTotalMinor, unnamedMinor, unsettledMinor, currency, orderReference, warnings, text: stockOnly ? t('refund_form.confirm_stock_only', { reference: orderReference })
      : t('refund_form.confirm_text', { amount: fmt(shownTotalMinor ?? 0), reference: orderReference }) });
    setConfirming(true);
  };
  const confirm = async () => {
    if (!confirming || monotonicNow() - confirmShownAt.current < CONFIRM_PRESS_GUARD_MS) return;
    if (closes || invalid || online === false || busyRef.current || ownPaymentGone || estimate) return;
    busyRef.current = true;
    setSending(orderNow);
    setThrown('');
    // The parse errors above prevent confirmation until all three amounts are numbers.
    const value: RefundFormValue = {
      lines: priced.lines,
      shippingMinor: shippingMinor as number,
      adjustmentMinor: refundVersion === 2 ? adjustmentMinor as number : (adjustmentMinor as number) + roundingShareMinor,
      ...(refundVersion === 2 && roundingShareMinor !== 0 ? { cashRoundingMinor: roundingShareMinor } : {}),
      totalMinor: shownTotalMinor!,
      destination,
      reason: reason.trim(),
    };
    // ADR-097: the refund's tax by rate, for the record only; the payload stays as the wire defines it.
    // #2029: the remainder share's split by rate is the platform's, so its refund carries no tax record and the Z flags that tax partial.
    try { const tax = ready !== undefined ? ready.tax : remainderMinor !== 0 ? undefined : refundTaxOf({
      lines, refunds, request, partQuantities: takesParts,
      ...(unroundedBasis ? { unrounded: unroundedBasis } : {}),
      ...(orderTaxLines ? { orderTaxLines } : {}),
      ...((shippingMinor as number) > 0
        ? { shipping: { lines: shippingLines, refundableMinor: refundableShippingMinor, amountMinor: shippingMinor as number } } : {}),
    });
      await onConfirm(value, tax ? { tax } : {});
    } catch (e) {
      setThrown(errorText(t, e));
    } finally {
      busyRef.current = false;
      setSending(null);
      setConfirming(false);
    }
  };

  const footerClass = layout === 'dialog'
    ? '-mx-6 flex-row justify-end gap-2 border-t border-border px-6 pt-4'
    : 'flex-row justify-end gap-2 border-t border-border pt-4';

  return (
    <View testID="refund-form" className="flex-1 flex-col gap-4">
      <ScrollView className="flex-1" contentContainerClassName="gap-4">
        <View className="flex-row justify-between gap-2">
          <Text className="text-muted-foreground">{t('common.total')}</Text><Text testID="refund-order-total">{fmt(orderTotalMinor)}</Text>
        </View>
        {refundedMinor > 0 && <View className="flex-row justify-between gap-2">
          <Text className="text-muted-foreground">{t('refund_form.previously_refunded')}</Text><Text testID="refund-previously-refunded">{fmt(-refundedMinor)}</Text>
        </View>}
        {!stacked && <View className="flex-row items-end gap-2 border-b border-border pb-2">
          <Text className={`${LINE_COLUMNS.product} ${LINE_CAPTION}`}>{t('common.product')}</Text>
          <Text className={`${LINE_COLUMNS.price} ${LINE_CAPTION}`}>{t('common.price')}</Text>
          <Text className={`${LINE_COLUMNS.qty} ${LINE_CAPTION}`}>{t('refund_form.qty')}</Text>
          <View testID="refund-head-qty" className={LINE_COLUMNS.refundQty}>
            <Text style={HIDDEN_LABEL}>{t('refund_form.refund_qty')}</Text>
            <View aria-hidden>
              <Text className={LINE_CAPTION}>{t('refund_form.refund_qty_short')}</Text>
            </View>
          </View>
          <View testID="refund-head-amount" className={LINE_COLUMNS.refundAmount}>
            <Text style={HIDDEN_LABEL}>{t('refund_form.refund_amount')}</Text>
            <View aria-hidden>
              <Text className={LINE_CAPTION}>{t('refund_form.refund_amount_short')}</Text>
            </View>
          </View>
          <Text className={`${LINE_COLUMNS.restock} ${LINE_CAPTION}`}>{t('refund_form.restock')}</Text>
        </View>}
        {lines.map(({ id, name, quantity, totalMinor, taxMinor, soldTotalMinor, soldTaxMinor }, index) => {
          const { refundableQuantity } = available[index];
          const quoteLine = ready?.lines?.find((line) => line.orderLineId === id);
          // Sold figures win because live totals can shrink on return.
          const priceTaxMinor = priceTax === 'excl' ? 0 : soldTaxMinor ?? taxMinor;
          const units = quantityUnits(quantity);
          const unitMinor = units > 0n
            ? Number(roundRatio(BigInt((soldTotalMinor ?? totalMinor) + priceTaxMinor) * quantityUnits(1), units, 'half_up')) : 0;
          const muted = stacked ? 'text-muted-foreground' : undefined;
          const price = <Text testID={`refund-line-price-${id}`} className={muted}>{plain(unitMinor)}</Text>;
          const remaining = <Text testID={`refund-remaining-${id}`} className={muted}>{quantityText(refundableQuantity)}</Text>;
          const limitText = t('refund_form.qty_max', { left: quantityText(refundableQuantity) });
          const chosen = quantities[id] ?? 0;
          const keep = (next: number) => {
            setMoved(false);
            setQuantities((current) => ({ ...current, [id]: next }));
            setKeypadErrors((current) => ({ ...current, [id]: '' }));
          };
          // The row keeps the box at its own width. The keypad knows no maximum: a higher number above the limit is refused
          // while the keypad is open (a press on +), and kept once it has closed. A lower one is always kept.
          const quantityBox = <View testID={`refund-qty-${id}`} className="flex-row">
            <QuantityKeypad name={name} value={chosen} allowDecimal={takesParts} disabled={partLine !== undefined || (refundableQuantity === 0 && chosen === 0)}
              onCommit={(next) => {
                if (next > refundableQuantity && next > chosen) {
                  refusedQuantity.current = next;
                  return limitText;
                }
                // A whole step down from a part quantity left over (0.5) would be below 0.
                keep(Math.max(0, next));
                return null;
              }}
              onRefused={(message) => {
                if (message === limitText) keep(refusedQuantity.current);
                else setKeypadErrors((current) => ({ ...current, [id]: message }));
              }} />
          </View>;
          const quantityError = partLine ? undefined : !takesParts && !Number.isInteger(chosen) ? t('refund_form.whole_quantity', { name })
            : chosen > refundableQuantity ? limitText : keypadErrors[id];
          const limitMessage = quantityError
            ? <Text role="alert" testID={`refund-qty-error-${id}`} className="text-destructive">{quantityError}</Text> : null;
          const alreadyRefunded = quoteLine?.refundedMinor;
          const loweredMessage = quoteLine?.loweredBy && !quoteLine.stockOnly
            ? <Text testID={`refund-lowered-${id}`} className="text-muted-foreground">
              {quoteLine.loweredBy === 'order' ? t('refund_form.lowered_order')
                : alreadyRefunded !== undefined && Number.isSafeInteger(alreadyRefunded) && alreadyRefunded > 0
                  ? t('refund_form.lowered_line', { amount: fmt(alreadyRefunded) })
                  : t('refund_form.lowered_line_unknown')}
            </Text> : null;
          const amount = <Text testID={`refund-line-amount-${id}`} className={estimate ? 'text-muted-foreground' : undefined}>
            {plain(ready !== undefined ? (quoteLine ? quoteLine.netMinor + quoteLine.taxMinor : 0)
              : priced.priced.find((line) => line.orderLineId === id)?.totalMinor ?? 0)}
          </Text>;
          const checkbox = <Checkbox testID={`refund-restock-${id}`} accessibilityLabel={t('refund_form.restock_line', { name })}
            checked={restock[id] ?? defaultRestock}
            onCheckedChange={(checked) => { setMoved(false); setRestock((current) => ({ ...current, [id]: checked })); }} />;
          if (stacked) return <View key={id} testID={`refund-line-${id}`} className="gap-1 border-b border-border py-2">
            <View className="flex-row items-center gap-2">
              <Text className="min-w-0 flex-1">{name}</Text>
              <Text className="text-xs text-muted-foreground">{t('refund_form.restock')}</Text>
              {checkbox}
            </View>
            {/* Wrap the row so a long price is never cut off. */}
            <View className="flex-row flex-wrap items-center gap-2">
              <View className="grow flex-row items-center gap-1">
                {price}<Text className={muted}>×</Text>{remaining}
              </View>
              <Text style={HIDDEN_LABEL}>{t('refund_form.refund_qty')}</Text>
              {quantityBox}
              <View className="ml-auto min-w-20 items-end">
                <Text style={HIDDEN_LABEL}>{t('refund_form.refund_amount')}</Text>
                {amount}
              </View>
            </View>
            {limitMessage}
            {loweredMessage}
          </View>;
          return <Fragment key={id}>
            <View testID={`refund-line-${id}`} className={limitMessage || loweredMessage
              ? 'flex-row items-center gap-2 py-2'
              : 'flex-row items-center gap-2 border-b border-border py-2'}>
              <View className={LINE_COLUMNS.product}><Text numberOfLines={2}>{name}</Text></View>
              <View className={LINE_COLUMNS.price}>{price}</View>
              <View className={LINE_COLUMNS.qty}>{remaining}</View>
              <View className={LINE_COLUMNS.refundQty}>{quantityBox}</View>
              <View className={LINE_COLUMNS.refundAmount}>{amount}</View>
              <View className={`${LINE_COLUMNS.restock} items-start`}>{checkbox}</View>
            </View>
            {limitMessage}
            {loweredMessage}
            {(limitMessage || loweredMessage) && <View testID={`refund-line-divider-${id}`} className="border-b border-border" />}
          </Fragment>;
        })}
        {refundableShippingMinor > 0 && <View className="gap-2">
          <Label nativeID="refund-shipping-label" className="text-muted-foreground">{t('common.shipping')}</Label>
          <Input><Input.Field testID="refund-shipping" accessibilityLabel={t('common.shipping')}
            accessibilityLabelledBy="refund-shipping-label" keyboardType="decimal-pad" placeholder={plain(0)} className="text-right"
            value={shippingText} onChangeText={(text) => { setMoved(false); setShippingText(text); }} /></Input>
          <Text className="text-muted-foreground">{t('refund_form.shipping_up_to', { amount: fmt(refundableShippingMinor) })}</Text>
        </View>}
        <View className="gap-2">
          <Label nativeID="refund-adjustment-label" className="text-muted-foreground">{t('refund_form.adjustment')}</Label>
          <Input><Input.Field testID="refund-adjustment" accessibilityLabel={t('refund_form.adjustment')}
            accessibilityLabelledBy="refund-adjustment-label" placeholder={plain(0)} className="text-right"
            value={adjustmentText} onChangeText={(text) => { setMoved(false); setAdjustmentText(text); }} /></Input>
          <Text className="text-muted-foreground">{t('refund_form.adjustment_hint')}</Text>
        </View>
        <View className="gap-2">
          <Label nativeID="refund-reason-label" className="text-muted-foreground">{t('refund_form.reason')}</Label>
          <Textarea testID="refund-reason" accessibilityLabel={t('refund_form.reason')}
            accessibilityLabelledBy="refund-reason-label" placeholder={t('refund_form.reason_placeholder')} maxLength={500}
            value={reason} onChangeText={setReason} />
        </View>
        {originalMethod && <View className="gap-2">
          <Text>{t('refund_form.destination')}</Text>
          {ownPaymentOnly ? originalMethod.available && <Text testID="refund-destination-only">{t('refund_form.to_method', { method: originalMethod.title })}</Text>
          : <View className="flex-row flex-wrap gap-2">
            {(['original_method', 'cash'] as const).map((option) => <Pressable key={option}
              testID={`refund-destination-${option}`} accessibilityRole="button"
              // v2 Chip: a toggle button is aria-pressed on web (aria-selected is not allowed on role button); accessibilityState.selected is the native announcement.
              accessibilityState={{ selected: destination === option }} aria-pressed={destination === option}
              disabled={option === 'original_method' && !originalMethod.available} onPress={() => { if (option !== destination) setMoved(false); setPicked(option); }}
              className={`rounded-md border border-border px-3 py-2 min-h-11 ${destination === option ? 'bg-primary' : 'bg-card'}`}>
              <Text className={destination === option ? 'text-primary-foreground' : 'text-foreground'}>
                {option === 'original_method' ? t('refund_form.to_method', { method: originalMethod.title }) : t('refund_form.via_cash')}
              </Text>
            </Pressable>)}
          </View>}
          {!originalMethod.available && <Text testID="refund-method-unavailable" className="text-xs text-muted-foreground">
            {t('refund_form.method_unavailable')}
          </Text>}
        </View>}
        {roundingShareMinor !== 0 && <View className="flex-row justify-between gap-2">
          <Text>{t('refund_form.rounding')}</Text><Text testID="refund-rounding">{fmt(roundingShareMinor)}</Text>
        </View>}
        {remainderMinor !== 0 && <View className="flex-row justify-between gap-2">
          <Text>{t('refund_form.remainder')}</Text><Text testID="refund-remainder">{fmt(remainderMinor)}</Text>
        </View>}
        <View className="flex-row justify-between gap-2 border-t border-border pt-2">
          {estimate ? <Text testID="refund-estimate-label" className="text-muted-foreground">{t('refund_form.estimate')}</Text>
            : <Text className="font-semibold">{t('refund_form.refund_total')}</Text>}
          <Text testID="refund-total" className={estimate ? 'text-muted-foreground' : 'font-semibold'}>{fmt(shownTotalMinor ?? 0)}</Text>
        </View>
        {cashStep && <Text testID="refund-cash-step" className="text-muted-foreground">
          {t('refund_form.cash_step', { amount: fmt(shownTotalMinor), step: fmt(cashIncrementMinor!) })}
        </Text>}
        {stockOnly && <Text testID="refund-stock-only" className="text-muted-foreground">{t('refund_form.stock_only')}</Text>}
      </ScrollView>
      {online === false && <Text testID="refund-offline-reason" className="text-muted-foreground">{t('refund_form.offline')}</Text>}
      {invalid && online !== false && <Text testID="refund-invalid" className="text-muted-foreground">{invalid}</Text>}
      {matching?.status === 'refused' && <Text testID="refund-quote-refused" className="text-destructive">{matching.message ?? t('refund_form.quote_refused')}</Text>}
      {matching?.status === 'failed' && <View className="flex-row flex-wrap items-center gap-2">
        <Text testID="refund-quote-failed" className="text-destructive">{t('refund_form.quote_failed')}</Text>
        {onRetry && <Button testID="refund-quote-retry" variant="outline" size="sm" onPress={onRetry}><Text>{t('common.retry')}</Text></Button>}
      </View>}
      {!!(error ?? thrown) && <Text testID="refund-error" className="text-destructive">{error ?? thrown}</Text>}
      {moved && changed && Number.isFinite(shownTotalMinor) && <Text role="alert" testID="refund-moved" className="text-destructive">
        {namesAmounts ? t('refund_form.moved', { from: fmt(agreed.totalMinor ?? 0), to: fmt(shownTotalMinor!) }) : t('refund_form.changed')}
      </Text>}
      <View className={footerClass}>
        <Button testID="refund-cancel" variant="outline" onPress={onCancel}><Text>{t('common.cancel')}</Text></Button>
        <Button testID="refund-submit" disabled={disabled} onPress={openConfirm}>
          <Text>{!refundReady ? t('refund_form.process')
            : stockOnly ? t('refund_form.submit_stock_only')
            : t(destination === 'cash' ? 'refund_form.submit_cash' : 'refund_form.submit_method', { amount: fmt(shownTotalMinor ?? 0) })}</Text>
        </Button>
      </View>
      <AlertDialog open={confirming} onOpenChange={(open) => { if (!busyRef.current) setConfirming(open); }}>
        <AlertDialogContent testID="refund-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('refund_form.confirm_title')}</AlertDialogTitle>
            {/* The dialog has one description, so the warnings are in it: a screen reader reads them with the question. */}
            {agreed?.warnings.length ? <AlertDialogDescription>
              {agreed.warnings.map(({ testID, text }) => <Fragment key={testID}><PlainText testID={testID}>{text}</PlainText>{'\n'}</Fragment>)}
              <PlainText testID="refund-confirm-text">{agreed.text}</PlainText>
            </AlertDialogDescription> : <AlertDialogDescription testID="refund-confirm-text">
              {agreed?.text}
            </AlertDialogDescription>}
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel asChild>
              <Button testID="refund-confirm-cancel" variant="outline" className="min-h-11" disabled={busy}><Text>{t('common.cancel')}</Text></Button>
            </AlertDialogCancel>
            <Button testID="refund-confirm" variant="destructive" className="min-h-11" disabled={disabled || closes} onPress={confirm} {...ignoreHeldEnterProps()}>
              <Text>{busy ? t('refund_form.refunding') : agreed?.warnings.length ? t('refund_form.refund_anyway') : t('refund_form.process')}</Text>
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </View>
  );
}
