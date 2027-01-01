import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { buildReceiptData, capturedMinor, displayLineOriginalMinor, displayLineTotalMinor, goneLineWayOut, isInMotion, META_CHANGE_REFUSED, META_INVALID, SALE_SETTLE_ONLY, SALE_SETTLE_ONLY_PARK, settleOnlySentence, TAX_EXEMPT_REASON_LOCKED, TAX_EXEMPT_REASON_NEEDS_TEXT, TAX_EXEMPT_REASON_NOT_EXEMPT, TAX_EXEMPT_REASON_UNAVAILABLE } from '@tallyui/pos';
import type { LineTaxLine, Order, useSale } from '@tallyui/pos';
import type { SaleRemoval } from '@tallyui/pos';
import { ORDER_CUSTOM_LINE_SKU_MAX, ORDER_LINE_SKU_MAX, useFormatMoney, type PaymentMethodDescriptor } from '@tallyui/core';
import { CartColumnHeads, CartFoot, CartLine, CartLineActions, CartPanel, CartTotal, type CartFootAction } from '../cart';
import { CartChargeLine } from '../cart/cart-charge-line';
import { CartLineStrip, CartLineStripGroup, type CartLineStripProps } from '../cart/cart-line-strip';
import { MotionRows } from '../cart/cart-row-motion';
import { cartColumnSlots, cartShowsPrice } from '../cart/cart-columns';
import type { CartColumnSettings } from '../cart/cart-columns';
import { DiscountChips, DiscountForm } from './discount-form';
import { PriceForm } from './price-form';
import { LineRecordEditor } from './line-record-editor';
import { ChargeForm } from './charge-form';
import { NUMBER_TOO_LARGE, READ_AS_SCAN, refusesDigits } from './entry-limits';
import { LinePopover } from './line-popover';
import { OrderNoteSheet } from './order-note-sheet';
import { TenderLedger } from './tender-ledger';
import { CheckoutTitle } from './checkout-title';
import { Notice, ShoppingCartIcon } from '../ui';
import { TextClassContext } from '@tallyui/primitives';
import { useT } from '../i18n';
import { useIsPhone } from '../lib/use-is-phone';
import { useShortcut } from '../shell/shortcuts';
import { saleErrorText } from './sale-error-text';
import { DiscardPayBack } from './discard-pay-back';
import { EnteredPaymentAlert } from './entered-payment-alert';

// v2's empty cart draws its cart glyph at Icon size 3xl (size-8, 32 px).
const EMPTY_ICON_SIZE = 32;

// An exempt sale shows no rates, but an amount that includes its tax is still less that tax.
function beforeExemption(order: Order) {
  return order.exemptedFrom ?? order;
}

function sameTaxRates(rates: LineTaxLine[], before: LineTaxLine[]) {
  return rates.length === before.length && rates.every((rate, i) => {
    const previous = before[i];
    return rate.ratePpm === previous?.ratePpm && (rate.compound ?? false) === (previous.compound ?? false);
  });
}

function samePercentFees(now: Order, was: Order) {
  const fees = (now.fees ?? []).filter((fee) => fee.percent !== undefined);
  const before = (was.fees ?? []).filter((fee) => fee.percent !== undefined);
  return fees.length === before.length && fees.every((fee, i) => {
    const previous = before[i];
    return previous !== undefined && fee.percent === previous.percent && fee.amountIncludesTax === previous.amountIncludesTax
      && sameTaxRates(fee.taxLines, previous.taxLines);
  });
}

/** `taxLabel` names each tax row; VAT isn't universal, so a platform passes its own (medusapos passes `VAT ${rate}%`). */
export function Cart({ sale, taxLabel, taxDisplay = 'itemized', canEditPrice = false, canDiscount = true, canEditChargeAmount = true, canEditTax = true, onPriceChange, quickDiscounts, taxClasses, afterSubtotal, showTotal = true, couponDiscountMinor, orderActions = true, orderDiscountChips = true, checkout, noteSheet, tenderLedger, picker, lineEditor = 'inline',
  lineCommit = 'apply', onRemoved, approveReturn, onOpenParked, columns, chargeTaxSwitch = true, shippingMethods, checkoutTitle = false, skuMaxLength,
  emptyIcon = <ShoppingCartIcon size={EMPTY_ICON_SIZE} />, emptyText }:
  { sale: ReturnType<typeof useSale>;
    /** v2's Undo toast: called after one of the Cart's own controls removed a line, fee or shipping row (Remove, the strip's swipe, the popover's Remove or trash, − or a quantity of 0), with the row as it was just before. Pass it to `sale.restore()` to put the row back. Not called when the sale refused the remove, nor for removes the host makes itself. */
    onRemoved?: (removal: SaleRemoval) => void;
    /** Asked before a write from the Cart gives back more than now (a line's quantity goes below 0, or further below, or the price of a line below 0 goes up), e.g. for a manager's approval. `quantity` and `unitPriceMinor` are the line's as they would be after the write. Nothing is written until it answers `true`, and then only if the line is still as it was. One question at a time: a write that needs another is dropped. While given, the tax controls in a returned custom line's Edit are read-only. Absent: no question. */
    approveReturn?: (input: { orderId: string; lineId: string; name: string; quantity: number; unitPriceMinor: number }) => Promise<boolean>;
    /** #2497: Open Parked on the notice that the till moved unfinished sales to Parked (sale.demoted). Absent: the notice offers Dismiss only. */
    onOpenParked?: () => void;
    /** Names each tax row from its rate. The second argument carries the row's own tax `code` (when it has one) and `ratePpm`, so two rates with the same percentage can be told apart. */
    taxLabel?: (ratePpm: number, rate: { code?: string; ratePpm: number }) => string;
    /** `itemized` (default): one row per rate, under `taxLabel`. `single`: one "Total Tax" row with the order's total tax, drawn only when that is not 0. */
    taxDisplay?: 'itemized' | 'single';
    taxClasses?: ReadonlyArray<{ id: string; label: string }>;
    /** Shows a Price action on each line and the Regular Price field in a line's Edit form. Pass the till's own permission; neither is shown without it. */
    canEditPrice?: boolean;
    /** `false`: no way to give a discount (actions, button, shortcut, quick keys); applied ones show and cannot be removed. Default `true`. */
    canDiscount?: boolean;
    /** `false`: Edit on a fee or shipping line shows its amount read-only; Add charge is unchanged. Pass the till's price-edit
     * permission; `canEditPrice` does not do this. Default `true`. */
    canEditChargeAmount?: boolean;
    /** `false`: the tax controls of Add charge, of a charge's Edit and of a custom line's Edit are read-only. Default `true`. */
    canEditTax?: boolean;
    /** Called after a price is applied, for the app's audit log. The reason is kept only here. */
    onPriceChange?: (change: { lineId: string; fromMinor: number; toMinor: number; reason?: string }) => void;
    /** v2's quick-discount keys on each line's Price form (e.g. the app's `cart.quickDiscounts` setting); needs `canEditPrice`. */
    quickDiscounts?: readonly number[];
    /** The store's SKU caps for the line record editor. An omitted key defaults to the order.create bound: `custom` 64, `product` 100. */
    skuMaxLength?: { custom?: number; product?: number };
    /** Rows under the totals' Subtotal, e.g. the platform's coupon chips (passed to CartTotal). */
    afterSubtotal?: ReactNode;
    /** Draws the totals' Total row. Pass `false` for v2's cart, where the total is on the Checkout button (`checkout`). Default `true`. */
    showTotal?: boolean;
    /** The coupon amount the app itemises in `afterSubtotal` (e.g. Σ `order.display.coupons` and, with
     * `orderDiscountChips={false}`, `order.display.orderDiscountMinor`), in integer minor units of
     * the order's currency, in the display mode. When given, the Discount row shows the other discounts only (the
     * totals' discount minus this) and is hidden when they come to 0. Absent: the Discount row is the whole discount. */
    couponDiscountMinor?: number;
    /** Cart's own Order discount and Add charge controls; pass `false` when the app hosts them in its own menu (v2's
     * cart "+" menu). Applied discounts and charges still show and can be removed. */
    orderActions?: boolean;
    /** Draws the applied order discounts as removable chips under the lines. Pass `false` when the app draws them itself,
     * e.g. as a removable Discount row in `afterSubtotal`; add their amount (`order.display.orderDiscountMinor`) to
     * `couponDiscountMinor` so the Discount row does not count them twice. Default `true`. */
    orderDiscountChips?: boolean;
    /** Swaps the Cash and Card terminal row for v2's foot, `CartFoot`: "Checkout {total}" calls `onCheckout`, and the
     * ⋮ lists `actions` in a menu (with `noteSheet`'s Order details first; with Order details alone the ⋮ opens it directly),
     * with `note` above the buttons. Absent: the Cash and Card terminal row. */
    checkout?: { onCheckout: () => void; actions?: readonly CartFootAction[]; note?: { text: string; onPress: () => void } };
    /** WCPOS v2's checkout title: during tender and on the receipt, the order reference, customer (or Guest), day and time sit above the lines. Set `hour12` to override the locale's clock. Default `false`. */
    checkoutTitle?: boolean | { hour12?: boolean };
    /** v2's note editing, owned by the Cart: the ⋮ gains "Order details", which opens `OrderNoteSheet`
     * on `sale.order.note` (the ⋮ opens it at once when there are no `checkout.actions`, else it is the menu's first
     * item), and the note row above the buttons shows that note and opens the sheet too. `label`
     * names the note (default "Customer note"; a platform whose note the customer never sees passes its own, e.g.
     * "Order note"). Needs `checkout`; when given, it replaces `checkout.note`. With `tenderLedger`, an "Order details"
     * button under the ledger opens the same sheet while the sale is in tender.
     * `customFields` adds v2's Custom fields to the sheet, editing `sale.order.meta` through `sale.setMeta`. */
    noteSheet?: { label?: string; customFields?: boolean; /** v2's JSON tab on Order details, showing `sale.order`. */ json?: boolean;
      /** v2's Print on Order details; see OrderNoteSheet `onPrint`. */ onPrint?: () => void;
      /** Which edge Order details opens from; see OrderNoteSheet `side`. */ side?: ComponentProps<typeof OrderNoteSheet>['side'];
      /** The host's footer buttons on Order details (v2's Void); see OrderNoteSheet `actions`. */ actions?: ReactNode;
      /** v2's Hand over block on Order details; see OrderNoteSheet `handOver`. */ handOver?: ComponentProps<typeof OrderNoteSheet>['handOver'] };
    /** v2's checkout cart (stilled-cart.tsx): while `sale.stage` is tender, the payments ledger (each leg with its status and Cancel payment, then Total, Paid and Remaining) sits under the totals in place of the foot. On the receipt, the ledger and lines are read-only. `methods` names the legs, as on Tender. Pair it with `<Tender ledger={false} />`. `confirmVoid` asks v2's "Cancel this payment?" before a leg is voided (default `false`). `beforeVoid` runs before Cancel payment voids a leg, as on TenderLedger. `legNote` draws the host's muted line under a leg (e.g. Recorded offline). */
    tenderLedger?: { methods?: PaymentMethodDescriptor[]; confirmVoid?: boolean; beforeVoid?: ComponentProps<typeof TenderLedger>['beforeVoid']; afterVoid?: ComponentProps<typeof TenderLedger>['afterVoid']; approveRelease?: ComponentProps<typeof TenderLedger>['approveRelease']; partialDriver?: ComponentProps<typeof TenderLedger>['partialDriver']; drivers?: ComponentProps<typeof TenderLedger>['drivers']; legNote?: ComponentProps<typeof TenderLedger>['legNote'];
      /** Draws the lines read-only during tender, as with `picker`. Default `false`. */ readOnlyLines?: boolean };
    /** WCPOS v2's split-by-item bill (stilled-cart.tsx): the cart is read-only, and each line whose quantity is a positive
     * whole number, whose total is not negative and that has units left unpaid shows this payment's `− n of unpaid +`
     * stepper in its quantity cell, with what the picked units add under it. `picked`: this payment's units per line id;
     * `paid`: the units earlier live payments took per line id; `unitMinor(lineId, units)`: the minor units `units` more
     * of that line add after the paid ones; `onPick(lineId, units)` sets this payment's units. */
    picker?: { picked: Readonly<Record<string, number>>; paid: Readonly<Record<string, number>>;
      unitMinor: (lineId: string, units: number) => number; onPick: (lineId: string, units: number) => void };
    /** `popover`: tapping a line's quantity or price opens v2's keypad (WCPOS cart cells/quantity-keypad.tsx and
     * cells/price.tsx), the price one with the quick-discount keys and the struck regular price. Popover mode draws no
     * button row under the line: Discount, Price (narrow cart) and Remove are in the quantity popover, Discount in the
     * price popover. Default `inline`: the − / + buttons and Price form. */
    lineEditor?: 'inline' | 'popover';
    /** With `lineEditor="popover"`, `close` gives both popovers v2's grow keypad (LinePopover's `commit="close"`): Done;
     * Escape closes without writing, any other close writes what was typed, and a refused price on that close shows under
     * the line. The quantity one adds − / + steppers that write at once, − turning into Remove at 1 (in place of the
     * Remove action). Default `apply`. */
    lineCommit?: 'apply' | 'close';
    /** v2's Cart Settings › Columns: which columns show, a Split link under a quantity above 1 (`quantity.split`) and the
     * SKU under the name (`name.sku`). Qty, Item, Price and Total show by default, with On Sale enabled for Price and Total. */
    columns?: CartColumnSettings;
    /** Shows ChargeForm's "Amount Includes Tax" switch on fees and shipping. Pass `false` to hide it, so a new charge takes
     * the store's tax mode; an existing charge keeps the flag it already has. Default `true`. */
    chargeTaxSwitch?: boolean;
    /** The store's shipping methods, passed to ChargeForm's `shippingMethods`: Add charge › Shipping and a shipping line's
     * edit form show the Shipping Method select, and the chosen id goes on the line as `methodId`. */
    shippingMethods?: ReadonlyArray<{ id: string; label: string }>;
    /** The empty cart's icon, centred above `emptyText` and hidden from screen readers. Default: v2's cart icon at 32 × 32 in the
     * muted colour. Pass `null` for no icon. */
    emptyIcon?: ReactNode;
    /** The empty cart's line is drawn as v2's EmptyState title (foreground, medium weight, centred).
     * Default: v2's "Tap a product to start a sale". */
    emptyText?: string;
  }) {
  const t = useT();
  const rowLabel = taxLabel ?? ((ratePpm: number) => t('pos_cart.tax_rate_label', { rate: ratePpm / 10000 }));
  const { order } = sale;
  const formatMoney = useFormatMoney();
  const unavailableKey = { remove: 'pos_cart.line_unavailable', discard: 'pos_cart.line_unavailable_discard', cancel_payment: 'pos_cart.line_unavailable_cancel' }[goneLineWayOut(order) ?? 'remove'];
  /** In the tender stage the pane says it. */
  const finishedElsewhere = sale.finishedElsewhere && sale.stage.kind === 'cart' ? sale.finishedElsewhere : null;
  /** Said for as long as the sale is settle only, so a cleared error never hides why nothing can change. */
  const settleOnly = sale.settleOnly === true && !sale.finishedElsewhere && sale.stage.kind === 'cart' ? settleOnlySentence(order) : null;
  const error = sale.enteredPayment ? sale.error?.split(sale.enteredPayment.sentence).map(part => part.trim()).filter(Boolean).join(' ') : sale.error;
  const [noteOpen, setNoteOpen] = useState(false);
  const [taxExemptRefused, setTaxExemptRefused] = useState(false);
  const [metaRefused, setMetaRefused] = useState(false);
  const [reasonDraft, setReasonDraft] = useState({ text: '', certificateId: '' });
  const [taxExemptReasonRefused, setTaxExemptReasonRefused] = useState(false);
  const [reasonAlert, setReasonAlert] = useState(false);
  useEffect(() => {
    if (!sale.taxExempt) {
      setReasonDraft({ text: '', certificateId: '' });
      setTaxExemptReasonRefused(false);
    }
  }, [sale.taxExempt]);
  useEffect(() => {
    if (!sale.taxExemptReasonMissing) setReasonAlert(false);
  }, [sale.taxExemptReasonMissing]);
  const onNoteOpenChange = (open: boolean) => {
    if (open) setReasonDraft({ text: sale.taxExemptReason?.text ?? '', certificateId: sale.taxExemptReason?.certificateId ?? '' });
    setTaxExemptReasonRefused(false);
    setTaxExemptRefused(false);
    setMetaRefused(false);
    setNoteOpen(open);
  };
  const payWithReason = (onPay: () => void) => {
    if (sale.taxExemptReasonMissing) setReasonAlert(true);
    else onPay();
  };
  // v2's empty cart: an icon and a line, no heads and no foot. A fee or shipping row alone keeps the cart.
  const empty = !order.lineItems.length && !order.fees?.length && !order.shipping?.length;
  const money = (amount: number) => ({ amount, currency: order.currency });
  // order.display's figures (TallyUI ADR-063), with its tax split by rate; never app arithmetic (medusapos ADR 0008).
  const { totals, fees, shipping } = buildReceiptData(order, { storeName: '' });
  const taxRows = order.taxExempt === true ? [{ label: t('common.tax_exempt'), amount: money(0) }] : taxDisplay === 'single'
    ? totals.taxMinor !== 0 ? [{ label: t('common.total_tax'), amount: money(totals.taxMinor) }] : []
    : totals.taxLines.map((line) => ({ label: rowLabel(line.ratePpm, { code: line.code, ratePpm: line.ratePpm }), amount: money(line.amountMinor) }));
  // Each line before its discounts, with its own discounts' amounts. The order discounts are one figure: a single
  // order discount's chip carries it; several keep their own labels, as no single one has a display amount.
  const display = (lineId: string) => order.display.lines.find((line) => line.lineId === lineId)!;
  const orderAmounts = order.discounts.length === 1
    ? [{ discountId: order.discounts[0].id, amountMinor: order.display.orderDiscountMinor }] : [];
  // A line's Split refusal, shown under that line until its next split or another line's split attempt.
  const [splitError, setSplitError] = useState<{ lineId: string; message: string } | null>(null);
  const split = (lineId: string) => {
    const refused = sale.splitLine(lineId);
    setSplitError(refused === null ? null : { lineId, message: refused });
  };
  // A line's price refused on a popover close (lineCommit="close"), shown under it until that line's next price write.
  const [priceError, setPriceError] = useState<{ lineId: string; message: string } | null>(null);
  // One open form: a line's discount or price, the order's discount (lineId null), a new charge, or a charge's edit.
  const [openForm, setForm] = useState<{ type: 'discount'; lineId: string | null; focus?: boolean } | { type: 'price'; lineId: string } | { type: 'charge' }
    | { type: 'edit-line'; lineId: string }
    | { type: 'edit-charge'; kind: 'fees' | 'shipping'; id: string } | null>(null);
  // Closed, not only hidden, so a discount form does not come back with the permission.
  if (!canDiscount && openForm?.type === 'discount') setForm(null);
  // The picker's bill and the stilled tender cart are read-only: no form shows, nor any control that opens one.
  const finished = sale.stage.kind === 'receipt';
  const checkoutLike = sale.stage.kind === 'tender' || finished;
  const stilled = tenderLedger !== undefined && (finished || (tenderLedger.readOnlyLines === true && sale.stage.kind === 'tender'));
  const readOnly = picker !== undefined || stilled;
  const form = readOnly ? null : openForm;
  const Strip = readOnly ? ReadOnlyStrip : CartLineStrip;
  const chargesOffered = (sale.capabilities?.orderCreate ?? 0) >= 5;
  // #1115: front desk 2026-11-20, a Woo store at order.create 6+ takes a No tax shipping line (stock 2.0.4 proof F2).
  const shippingNoTax = (sale.capabilities?.orderCreate ?? 0) >= 6;
  // ADR-099 d4: a custom line's virtual and downloadable rows, only for a fact the store lists at order.create 14.
  const facts = (sale.capabilities?.orderCreate ?? 1) >= 14 ? sale.capabilities?.customLineFacts : undefined;
  const showOrderDiscount = !readOnly && order.lineItems.length > 0 && ((orderActions && canDiscount) || (orderDiscountChips && order.discounts.length > 0));
  const showOrderDiscountControl = showOrderDiscount && orderActions && canDiscount;
  const removeDiscount = canDiscount ? sale.removeDiscount : undefined;
  const quickKeys = canDiscount ? quickDiscounts : undefined;
  useShortcut('cart.discount', () => setForm({ type: 'discount', lineId: null, focus: true }), { enabled: showOrderDiscountControl });
  const showCharge = !readOnly && orderActions && chargesOffered;
  const discountForm = (lineId: string | null, title: string) => form?.type === 'discount' && form.lineId === lineId
    ? <DiscountForm key={lineId ?? 'order'} title={title} currency={order.currency} onClose={() => setForm(null)}
      autoFocus={form.focus === true}
      onApply={(discount) => sale.applyDiscount(lineId, discount)} /> : null;
  const pay = `min-h-12 flex-1 justify-center rounded-md bg-primary px-4 py-3 ${!order.lineItems.length ? 'opacity-50' : ''}`;
  // The Price column folds while picking, on a narrow cart or on a phone, in the heads and every line alike.
  const [cartWidth, setCartWidth] = useState<number>();
  const phone = useIsPhone();
  const showPrice = picker === undefined && cartShowsPrice({ cartWidth, phone });
  const showTotalColumn = cartColumnSlots(columns, { showPrice }).includes('total');
  // The price popover needs the Price column; on a narrow cart the Price action and form stay.
  const pricePopover = lineEditor === 'popover' && canEditPrice && showPrice;
  // A line's price write, from the Price form or the price popover; the reason is passed only to onPriceChange.
  const applyPrice = (line: typeof order.lineItems[number], amount: number, reason?: string) => {
    const fromMinor = line.unitPriceMinor;
    const write = (to: typeof sale) => {
      const refused = to.setUnitPrice(line.id, amount);
      if (refused === null) onPriceChange?.({ lineId: line.id, fromMinor, toMinor: amount, reason });
      if (refused === null) setPriceError((now) => (now?.lineId === line.id ? null : now));
      return refused;
    };
    if (!approveReturn || !sale.returnLines || line.quantity >= 0 || amount <= fromMinor) return write(sale);
    void askReturn(approveReturn, line, { quantity: line.quantity, unitPriceMinor: amount }, write);
    return null;
  };
  // sale.remove returns nothing, so a refused remove (editRefusal, which sets sale.error) is read back from the builder, and the strip brings the row back.
  const removeLine = (id: string) => {
    const before = sale.removal('line', id);
    sale.remove(id);
    if (sale.removal('line', id)) return 'refused';
    if (before) onRemoved?.(before);
    return null;
  };
  // The sale to write to when approveReturn's answer arrives; null while the cart is read-only or gone.
  const latestSale = useRef<typeof sale | null>(null);
  useLayoutEffect(() => { latestSale.current = readOnly ? null : sale; return () => { latestSale.current = null; }; });
  const asking = useRef(false);
  // Asks for the line as it would be (`next`), then calls `write` after a yes, if nothing it was asked about has changed.
  const askReturn = async (ask: NonNullable<typeof approveReturn>, { id, name, quantity, unitPriceMinor }: typeof order.lineItems[number],
    next: { quantity: number; unitPriceMinor: number }, write: (to: typeof sale) => unknown) => {
    if (asking.current) return;
    const then = sale.removal('line', id), was = then?.item as typeof order.lineItems[number] | undefined;
    if (!then || !was) return;
    asking.current = true;
    let approved = false;
    try { approved = await ask({ orderId: order.id, lineId: id, name, ...next }) === true; } catch { /* No answer is a no. */ }
    asking.current = false;
    // `removal` reads the sale as it is now, not as last drawn.
    const now = latestSale.current, held = now?.removal('line', id), line = held?.item as typeof order.lineItems[number] | undefined;
    const taxedLine = now && beforeExemption(now.order).lineItems.find((item) => item.id === id);
    const taxedWas = beforeExemption(sale.order).lineItems.find((item) => item.id === id);
    // `returnLines` too: without it the write would remove the line.
    if (approved && now?.returnLines && now.stage.kind !== 'receipt' && now.stage.kind === sale.stage.kind && held?.orderId === order.id
      && line?.quantity === quantity && line.unitPriceMinor === unitPriceMinor
      // Another tax, or another sale (also this one parked and resumed), can give back more than what was approved.
      && held.taxContext === then.taxContext && held.epoch === then.epoch
      // A resumed sale's held rates end with its payment.
      && sameTaxRates(line.taxLines, was.taxLines)
      && taxedLine && taxedWas && sameTaxRates(taxedLine.taxLines, taxedWas.taxLines)
      // A returned line takes its part of a percent fee down with it.
      && samePercentFees(beforeExemption(now.order), beforeExemption(sale.order))
      && line.taxClass === was.taxClass && line.taxStatus === was.taxStatus && now.taxExempt === sale.taxExempt) write(now);
  };
  const setQuantity = (line: typeof order.lineItems[number], quantity: number) => {
    const { id } = line;
    if (approveReturn && sale.returnLines && quantity < 0 && quantity < line.quantity) {
      void askReturn(approveReturn, line, { quantity, unitPriceMinor: line.unitPriceMinor }, (to) => to.setQuantity(id, quantity));
      return null;
    }
    const before = quantity <= 0 ? sale.removal('line', id) : null;
    const refused = sale.setQuantity(id, quantity);
    if (before && !sale.removal('line', id)) onRemoved?.(before);
    return refused;
  };
  const removeCharge = (kind: 'fees' | 'shipping', id: string) => {
    const removalKind = kind === 'fees' ? 'fee' : 'shipping';
    const before = sale.removal(removalKind, id);
    const refused = kind === 'fees' ? sale.removeFee(id) : sale.removeShipping(id);
    if (before && !sale.removal(removalKind, id)) onRemoved?.(before);
    return refused;
  };
  const unpaid = (line: typeof order.lineItems[number]) => line.quantity - (picker?.paid[line.id] ?? 0);
  const pickable = (line: typeof order.lineItems[number]) => Number.isInteger(line.quantity) && line.quantity > 0
    && display(line.id).amountMinor >= 0 && unpaid(line) > 0;
  const renderItem = (line: typeof order.lineItems[number]) => {
    const lineTotal = money(displayLineTotalMinor(order, line.id));
    const original = displayLineOriginalMinor(order, line.id);
    // A returned line has no discount of its own.
    const discountable = canDiscount && line.quantity >= 0;
    const plusDisabled = line.quantity < 0 && (!sale.returnLines || line.quantity + 1 >= 0);
    const pickedUnitPrice = picker && (picker.picked[line.id] ?? 0) > 0 ? money(picker.unitMinor(line.id, 1)) : undefined;
    return <View testID="cart-line-block" className={pickedUnitPrice ? 'rounded-md border border-primary bg-muted' : 'border-b border-border bg-card'}>
    <Strip name={line.name} amount={showTotalColumn ? formatMoney(lineTotal) ?? undefined : undefined} onEdit={() => setForm({ type: 'edit-line', lineId: line.id })} onRemove={() => removeLine(line.id)}>{(wrapTotal) => <CartLine name={line.name} attributes={line.attributes} quantity={line.quantity} unitPrice={money(line.unitPriceMinor)}
      regularUnitPrice={line.regularUnitPriceMinor === undefined ? undefined : money(line.regularUnitPriceMinor)}
      lineOriginalTotal={original === undefined ? undefined : money(original)}
      lineTotal={lineTotal} lineSubtotal={money(display(line.id).amountMinor)} showPrice={showPrice} pickedUnitPrice={pickedUnitPrice}
      columns={columns} sku={line.sku} imageUrl={line.imageUrl} onSplit={readOnly ? undefined : () => split(line.id)} picking={picker !== undefined}
      quantitySlot={picker ? pickable(line) ? <PickStepper picker={picker} id={line.id} name={line.name} unpaid={unpaid(line)}
        currency={order.currency} /> : undefined : !stilled && lineEditor === 'popover' ? <LinePopover kind="quantity" lineName={line.name} currency={order.currency}
        // A refused write already shows in the cart's sale.error alert. A number refused for its digits is never sent, so the line shows it until its quantity is written.
        value={line.quantity} onApply={(quantity) => {
          const refused = setQuantity(line, quantity);
          if (refused === null) setPriceError((now) => (now?.lineId === line.id && (refusesDigits(now.message) || now.message === READ_AS_SCAN) ? null : now));
          return refused;
        }} commit={lineCommit} signed={sale.returnLines && line.unitPriceMinor >= 0 && Number.isInteger(line.quantity)}
        onCloseRefused={(message) => { if (message === NUMBER_TOO_LARGE || message === READ_AS_SCAN) setPriceError({ lineId: line.id, message }); }}
        onRemove={lineCommit === 'close' ? () => removeLine(line.id) : undefined} actions={[
          ...(discountable && !pricePopover ? [{ id: 'discount', label: t('common.discount'), onPress: () => setForm({ type: 'discount', lineId: line.id }) }] : []),
          ...(canEditPrice && !pricePopover ? [{ id: 'price', label: t('common.price'), onPress: () => setForm({ type: 'price', lineId: line.id }) }] : []),
          ...(lineCommit === 'close' ? [] : [{ id: 'remove', label: t('pos_cart.remove_line'), destructive: true, onPress: () => removeLine(line.id) }]),
        ]} /> : undefined}
      priceSlot={pricePopover && !readOnly ? <LinePopover kind="price" lineName={line.name} currency={order.currency} value={line.unitPriceMinor}
        regularValue={line.regularUnitPriceMinor} actions={discountable ? [{ id: 'discount', label: t('common.discount'), onPress: () => setForm({ type: 'discount', lineId: line.id }) }] : []}
        quickDiscounts={quickKeys} textClassName="text-right text-base text-muted-foreground" onApply={(amount) => applyPrice(line, amount)}
        commit={lineCommit} onCloseRefused={(message) => setPriceError({ lineId: line.id, message })} /> : undefined} wrapTotal={wrapTotal} />}
    </Strip>
    {line.unavailable && !sale.finishedElsewhere ? <Text testID={`cart-line-${line.id}-unavailable`} className="px-3 text-sm text-destructive">{t(unavailableKey)}</Text> : null}
    {splitError?.lineId === line.id ? <Text accessibilityRole="alert" testID="cart-line-split-error"
      className="px-3 text-sm text-destructive">{saleErrorText(t, splitError.message)}</Text> : null}
    {priceError?.lineId === line.id ? <Text accessibilityRole="alert" testID="cart-line-price-error"
      className="px-3 text-sm text-destructive">{saleErrorText(t, priceError.message)}</Text> : null}
    {readOnly ? null : <DiscountChips discounts={line.discounts} amounts={display(line.id).discounts} currency={order.currency} onRemove={removeDiscount} />}
    {lineEditor === 'inline' && !readOnly ? <CartLineActions actions={[
      ...(discountable ? [{ id: 'discount', label: t('common.discount'), color: 'text-primary', onPress: () => setForm({ type: 'discount', lineId: line.id }) }] : []),
      ...(canEditPrice && !pricePopover ? [{ id: 'price', label: t('common.price'), color: 'text-primary', onPress: () => setForm({ type: 'price', lineId: line.id }) }] : []),
    ]}>
      <View className="flex-row gap-4 px-3 py-2">
        <Pressable accessibilityRole="button" accessibilityLabel={t('pos_cart.decrease_line', { name: line.name })}
          // A part below 1 goes to 0, which removes the line: less than 0 would be a part return, which is refused.
          onPress={() => setQuantity(line, line.quantity > 0 && line.quantity < 1 ? 0 : line.quantity - 1)} className="rounded-md border border-border bg-card px-3 py-2 min-h-11 min-w-11 items-center justify-center"><Text className="text-center text-foreground">−</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('pos_cart.increase_line', { name: line.name })}
          disabled={plusDisabled} accessibilityState={{ disabled: plusDisabled }}
          onPress={() => sale.setQuantity(line.id, line.quantity + 1)} className={`rounded-md border border-border bg-card px-3 py-2 min-h-11 min-w-11 items-center justify-center${plusDisabled ? ' opacity-50' : ''}`}><Text className="text-center text-foreground">+</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.remove_2', { name: line.name })}
          onPress={() => removeLine(line.id)} className="rounded-md border border-border bg-card px-3 py-2 min-h-11 min-w-11 items-center justify-center"><Text className="text-center text-foreground">{t('pos_cart.remove_line')}</Text></Pressable>
      </View>
    </CartLineActions> : null}
    {line.quantity < 0 ? null : discountForm(line.id, t('pos_cart.discount_on', { name: line.name }))}
    {canEditPrice && !pricePopover && form?.type === 'price' && form.lineId === line.id ? <PriceForm key={line.id} lineName={line.name}
      currency={order.currency} currentMinor={line.unitPriceMinor} quickDiscounts={quickKeys} onClose={() => setForm(null)}
      onApply={(amount, reason) => applyPrice(line, amount, reason)} /> : null}
    {form?.type === 'edit-line' && form.lineId === line.id ? <LineRecordEditor key={line.id} line={line} currency={order.currency} canEditPrice={canEditPrice}
      skuMaxLength={line.custom ? skuMaxLength?.custom ?? ORDER_CUSTOM_LINE_SKU_MAX : skuMaxLength?.product ?? ORDER_LINE_SKU_MAX}
      // Another tax can give back more, and approveReturn is not asked about tax, so a returned line keeps its own.
      lineTax={sale.capabilities?.lineTax} taxClasses={taxClasses} canEditTax={canEditTax && !(approveReturn && line.quantity < 0)} virtual={facts?.virtual} downloadable={facts?.downloadable}
      onApply={(patch) => sale.updateLine(line.id, patch)} onClose={() => setForm(null)} /> : null}
    </View>;
  };
  const restartAmounts = order.payments.flatMap(leg => {
    const over = sale.restartRelease(leg.id) === 'server_amount_differs', change = sale.restartAmountChange(leg.id);
    if (!over && !change) return [];
    const server = formatMoney(money(change?.serverMinor ?? leg.amountMinor)) ?? '';
    return <Text key={leg.id} testID={`cart-restart-${over ? 'over' : 'amount'}-${leg.id}`}>{change
      ? t(over ? 'pos_cart.restart_amount_over_line_from' : 'pos_cart.restart_amount_changed_line', { till: formatMoney(money(change.tillMinor)) ?? '', server })
      : t('pos_cart.restart_amount_over_line', { server })}</Text>;
  });
  const count = sale.demoted.length;
  const reason = sale.demoted.every(entry => entry.reason === sale.demoted[0]?.reason) ? sale.demoted[0]?.reason : undefined;
  const dismissDemoted = { label: t('pos_cart.demoted_dismiss'), onPress: () => sale.dismissDemoted(), testID: 'cart-demoted-dismiss' };
  const gone = sale.discountsRemoved, codes = gone?.coupons.join(', ') ?? '';
  return <View dataSet={{ print: 'hide' }} className="flex-1 min-h-0" onLayout={(event) => setCartWidth(event.nativeEvent.layout.width)}>
    {checkoutTitle && checkoutLike ? <CheckoutTitle order={order} hour12={typeof checkoutTitle === 'object' ? checkoutTitle.hour12 : undefined} testID="cart-checkout-title" /> : null}
    {sale.restored ? <Notice tone="info" testID="cart-restored" title={t('pos_cart.restored_title')}
      actions={[{ label: t('pos_cart.restored_dismiss'), onPress: () => sale.dismissRestored(), testID: 'cart-restored-dismiss' }]}>
      <Text>{t('pos_cart.restored_body')}</Text>
    </Notice> : null}
    {count > 0 ? <Notice tone="info" testID="cart-demoted" title={reason === 'other-register' ? t('pos_cart.demoted_other_register', { count })
      : reason === 'other-session' ? t('pos_cart.demoted_other_session', { count })
      : reason === 'card-payment' ? t('pos_cart.demoted_card_payment', { count }) : t('pos_cart.demoted_unfinished', { count })}
      actions={onOpenParked ? [{ label: t('pos_cart.demoted_open'), onPress: onOpenParked, testID: 'cart-demoted-open' }, dismissDemoted] : [dismissDemoted]} /> : null}
    {gone ? <Notice tone="info" testID="cart-discounts-removed" title={!gone.coupons.length ? t('pos_cart.discounts_removed_discount')
      : gone.coupons.length === 1 ? t(gone.discount ? 'pos_cart.discounts_removed_discount_coupon' : 'pos_cart.discounts_removed_coupon', { code: codes })
      : t(gone.discount ? 'pos_cart.discounts_removed_discount_coupons' : 'pos_cart.discounts_removed_coupons', { codes })}
      actions={[{ label: t('pos_cart.demoted_dismiss'), onPress: () => sale.dismissDiscountsRemoved(), testID: 'cart-discounts-removed-dismiss' }]} /> : null}
    {sale.restartLegs.unknown.length || sale.restartLegs.recheck.length || restartAmounts.length ? <Notice tone="warning" testID="cart-restart-legs" title={t('pos_cart.restart_title')}>
      {order.payments.filter((leg) => sale.restartLegs.unknown.includes(leg.id)).map((leg) => <Text key={leg.id} testID={`cart-restart-unknown-${leg.id}`}>{t('pos_cart.restart_unknown_line', { amount: formatMoney({ amount: leg.amountMinor, currency: order.currency }) ?? '' })}</Text>)}
      {order.payments.filter((leg) => sale.restartLegs.recheck.includes(leg.id)).map((leg) => <Text key={leg.id} testID={`cart-restart-recheck-${leg.id}`}>{t('pos_cart.restart_recheck_line', { amount: formatMoney({ amount: leg.amountMinor, currency: order.currency }) ?? '' })}</Text>)}
      {restartAmounts}
    </Notice> : null}
    {empty ? null : <CartColumnHeads showPrice={showPrice} columns={columns} picking={picker !== undefined} />}
    <CartLineStripGroup>
    {(closeOpen) => <CartPanel onLinesScroll={closeOpen} items={order.lineItems} renderItem={renderItem} pulseKey={(line) => line.quantity} identity={order.id}
    footerClassName="px-2 py-2"
    emptyState={empty ? <View testID="cart-empty" className="flex-1 items-center justify-center gap-2 p-6">
      {emptyIcon === null ? null : <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        className="text-muted-foreground"><TextClassContext.Provider value="text-muted-foreground">{emptyIcon}</TextClassContext.Provider></View>}
      <Text testID="cart-empty-text" className="text-foreground text-center font-medium">{emptyText ?? t('pos_cart.empty_cart_hint')}</Text>
      {/* The footer is gone, so a resume or coupon message on an empty cart shows here. */}
      <EnteredPaymentAlert sale={sale} />
      {error ? <Text accessibilityRole="alert" className="text-destructive">{saleErrorText(t, error)}</Text> : null}
    </View> : undefined}
    afterItems={<>
      {(['fees', 'shipping'] as const).map((kind) => <MotionRows key={kind} items={order[kind] ?? []} keyOf={(charge) => charge.id}
        pulseKey={() => 0} identity={order.id} renderItem={(charge, index) => {
          const total = money(order.display[kind]!.find((row) => row.id === charge.id)!.amountMinor);
          return <View testID={`cart-${kind === 'fees' ? 'fee' : 'shipping'}-${index}`} className="border-b border-border bg-card">
          <Strip name={charge.name} amount={showTotalColumn ? formatMoney(total) ?? undefined : undefined} onEdit={() => setForm({ type: 'edit-charge', kind, id: charge.id })}
            onRemove={() => removeCharge(kind, charge.id)}>
            {(wrapTotal) => <CartChargeLine name={charge.name} price={money(charge.amountMinor)} percent={charge.percent}
              total={total}
              showPrice={showPrice} columns={columns} picking={picker !== undefined} testID="cart-charge-line" wrapTotal={wrapTotal} />}
          </Strip>
          {form?.type === 'edit-charge' && form.kind === kind && form.id === charge.id ? <ChargeForm key={charge.id}
            kind={kind === 'fees' ? 'fee' : 'shipping'} initial={charge} currency={order.currency} lineTax={sale.capabilities?.lineTax}
            allowPercent pricesIncludeTax={chargeTaxSwitch ? order.pricesIncludeTax : undefined}
            taxClasses={taxClasses} shippingTaxFromStore={sale.capabilities?.taxRounding?.granularity === 'woocommerce'}
            shippingNoTax={shippingNoTax} shippingMethods={shippingMethods} onClose={() => setForm(null)}
            amountReadOnly={!canEditChargeAmount} taxReadOnly={!canEditTax}
            onApply={({ name, amountMinor, taxStatus, taxClass, amountIncludesTax, percent, methodId }) => {
              const patch: Parameters<typeof sale.updateFee>[1] & Parameters<typeof sale.updateShipping>[1] = {};
              if (name !== charge.name) patch.name = name;
              if ((taxStatus ?? 'taxable') !== (charge.taxStatus ?? 'taxable')) patch.taxStatus = taxStatus;
              if (taxClass !== charge.taxClass) patch.taxClass = taxClass;
              if (percent !== charge.percent || (percent === undefined && amountMinor !== charge.amountMinor)
                || (amountIncludesTax ?? order.pricesIncludeTax) !== (charge.amountIncludesTax ?? order.pricesIncludeTax)) {
                patch.amountMinor = amountMinor;
                patch.amountIncludesTax = amountIncludesTax;
                if (kind === 'fees') patch.percent = percent;
              }
              if (methodId !== ('methodId' in charge ? charge.methodId : undefined)) patch.methodId = methodId;
              if (!Object.keys(patch).length) return null;
              return kind === 'fees' ? sale.updateFee(charge.id, patch) : sale.updateShipping(charge.id, patch);
            }} /> : null}
          </View>;
        }} />)}
      {showOrderDiscount || showCharge ? <View className="gap-3 px-3 py-2">
      {showOrderDiscount ? <>
      {orderDiscountChips ? <DiscountChips discounts={order.discounts} amounts={orderAmounts} currency={order.currency}
        onRemove={removeDiscount} prefix={t('pos_cart.order_discount')} /> : null}
      {!showOrderDiscountControl ? null : form?.type === 'discount' && form.lineId === null ? discountForm(null, t('pos_cart.order_discount')) : <Pressable accessibilityRole="button"
        onPress={() => setForm({ type: 'discount', lineId: null })} className="self-start rounded-md border border-border bg-card px-4 py-2 min-h-11 justify-center">
        <Text className="text-foreground">{t('pos_cart.order_discount')}</Text></Pressable>}
      </> : null}
      {showCharge ? form?.type === 'charge' ? <ChargeForm currency={order.currency} lineTax={sale.capabilities?.lineTax}
        allowPercent pricesIncludeTax={chargeTaxSwitch ? order.pricesIncludeTax : undefined}
        taxClasses={taxClasses} shippingTaxFromStore={sale.capabilities?.taxRounding?.granularity === 'woocommerce'}
        shippingNoTax={shippingNoTax} shippingMethods={shippingMethods} onClose={() => setForm(null)}
        taxReadOnly={!canEditTax} virtual={facts?.virtual === true} downloadable={facts?.downloadable === true}
        onApply={({ kind, name, amountMinor, taxStatus, taxClass, amountIncludesTax, percent, methodId, virtual, downloadable }) => {
          const result = kind === 'custom' ? sale.addCustomLine({ name, priceMinor: amountMinor, taxStatus, taxClass,
            ...(virtual ? { virtual: true } : {}), ...(downloadable ? { downloadable: true } : {}) })
            : kind === 'fee' ? sale.addFee({ name, amountMinor, taxStatus, taxClass, amountIncludesTax, percent })
              : sale.addShipping({ name, amountMinor, taxStatus, taxClass, amountIncludesTax, ...(methodId ? { methodId } : {}) });
          return typeof result === 'string' ? result : null;
        }} /> : <Pressable accessibilityRole="button" onPress={() => setForm({ type: 'charge' })}
        className="self-start rounded-md border border-border bg-card px-4 py-2 min-h-11 justify-center">
        <Text className="text-foreground">{t('pos_cart.add_charge')}</Text></Pressable> : null}
    </View> : null}</>}
    footer={empty ? undefined : <View testID="cart-footer" className="gap-2">
      {/* Exclusive: subtotal − discount + fees + shipping + tax = total. Inclusive: subtotal − discount + fees + shipping =
        total, the tax "incl.", not added. */}
      <CartTotal className="px-0 py-0" subtotal={money(totals.subtotalMinor)} total={money(totals.totalMinor)}
        discount={money(couponDiscountMinor === undefined ? totals.discountMinor : Math.max(0, totals.discountMinor - couponDiscountMinor))}
        fees={money(fees.reduce((sum, row) => sum + row.amountMinor, 0))}
        shipping={money(shipping.reduce((sum, row) => sum + row.amountMinor, 0))}
        taxLines={taxRows} taxInclusive={order.taxExempt === true ? undefined : totals.taxInclusive} afterSubtotal={afterSubtotal} showTotal={showTotal} />
      <DiscardPayBack sale={sale} testID="cart-discard-pay-back" />
      {finishedElsewhere ? <Text accessibilityRole="alert" testID="cart-finished-elsewhere" className="text-destructive">{saleErrorText(t, finishedElsewhere)}</Text> : null}
      {settleOnly ? <Text accessibilityRole="alert" testID="cart-settle-only" className="text-destructive">{saleErrorText(t, settleOnly)}</Text> : null}
      <EnteredPaymentAlert sale={sale} />
      {error && error !== finishedElsewhere && !(sale.settleOnly && [SALE_SETTLE_ONLY, SALE_SETTLE_ONLY_PARK].includes(error)) ? <Text accessibilityRole="alert" className="text-destructive">{saleErrorText(t, error)}</Text> : null}
      {reasonAlert && sale.taxExemptReasonMissing ? <>
        <Text accessibilityRole="alert" testID="cart-tax-exempt-reason-alert" className="text-destructive">
          {noteSheet ? t('pos_cart.exempt_reason_in_details') : t('pos_cart.exempt_reason_needed')}
        </Text>
        {noteSheet && !(tenderLedger && checkoutLike) ? <Pressable accessibilityRole="button" testID="cart-tax-exempt-reason-details" onPress={() => onNoteOpenChange(true)} className="min-h-11 justify-center">
          <Text className="text-primary">{t('pos_cart.order_details')}</Text>
        </Pressable> : null}
      </> : null}
      {tenderLedger && checkoutLike ? <>
        <TenderLedger sale={sale} methods={tenderLedger.methods} confirmVoid={tenderLedger.confirmVoid} beforeVoid={tenderLedger.beforeVoid} afterVoid={tenderLedger.afterVoid} approveRelease={tenderLedger.approveRelease} partialDriver={tenderLedger.partialDriver} drivers={tenderLedger.drivers} legNote={tenderLedger.legNote} closing />
        {noteSheet && !finished ? <Pressable accessibilityRole="button" testID="cart-tender-order-details" onPress={() => onNoteOpenChange(true)} className="min-h-11 justify-center">
          <Text className="text-primary">{t('pos_cart.order_details')}</Text>
        </Pressable> : null}
      </> : picker ? null : checkout ? <CartFoot total={money(totals.totalMinor)} onCheckout={() => payWithReason(checkout.onCheckout)}
        more={noteSheet ? { label: t('pos_cart.order_details'), onPress: () => onNoteOpenChange(true) } : undefined} actions={checkout.actions}
        note={noteSheet ? { text: order.note, onPress: () => onNoteOpenChange(true) } : checkout.note} disabled={!order.lineItems.length} /> : <View className="flex-row gap-3">
        <Pressable accessibilityRole="button" disabled={!order.lineItems.length} onPress={() => payWithReason(() => sale.startTender('cash'))} className={pay}>
          <Text className="text-center font-semibold text-primary-foreground">{t('common.cash')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={!order.lineItems.length} onPress={() => payWithReason(() => sale.startTender('external'))} className={pay}>
          <Text className="text-center font-semibold text-primary-foreground">{t('pos_cart.card_terminal')}</Text>
        </Pressable>
      </View>}
      {noteSheet && noteOpen ? <OrderNoteSheet value={order.note} onChangeText={sale.setNote} json={noteSheet.json ? order : undefined} onPrint={noteSheet.onPrint}
        side={noteSheet.side} actions={noteSheet.actions} handOver={noteSheet.handOver}
        customFields={noteSheet.customFields ? {
          entries: order.meta ?? [],
          readOnly: sale.stage.kind !== 'cart' || sale.settleOnly === true || !!sale.enteredPayment || capturedMinor(order.payments) !== 0 || order.payments.some(isInMotion),
          onDismissError: () => setMetaRefused(false),
          onSet: (key, value) => { const ok = sale.setMeta(key, value); setMetaRefused(!ok); return ok; },
          error: metaRefused && sale.error && [META_INVALID, META_CHANGE_REFUSED].includes(sale.error) ? saleErrorText(t, sale.error) : null,
        } : undefined}
        label={noteSheet.label} onOpenChange={onNoteOpenChange} taxExempt={sale.taxExemptAvailable || sale.taxExempt ? {
          checked: sale.taxExempt, onCheckedChange: (on) => setTaxExemptRefused(sale.setTaxExempt(on) === false),
          error: taxExemptRefused && sale.error ? saleErrorText(t, sale.error) : null,
        } : undefined} taxExemptReason={sale.taxExemptReasonMode !== null ? {
          ...reasonDraft, required: sale.taxExemptReasonMode === 'required',
          notSent: sale.taxExemptReasonMode === 'optional' && !sale.taxExemptReasonSent,
          error: taxExemptReasonRefused && sale.error && [TAX_EXEMPT_REASON_LOCKED, TAX_EXEMPT_REASON_NEEDS_TEXT,
            TAX_EXEMPT_REASON_NOT_EXEMPT, TAX_EXEMPT_REASON_UNAVAILABLE].includes(sale.error) ? saleErrorText(t, sale.error) : null,
          onChange: (next) => {
            setReasonDraft(next);
            sale.setTaxExemptReason(null);
            const ok = sale.setTaxExemptReason(next);
            setTaxExemptReasonRefused(ok === false);
          },
        } : undefined} /> : null}
    </View>} />}
    </CartLineStripGroup>
  </View>;
}

/** A product, fee or shipping row on the picker's read-only bill: the row alone, no Edit or Remove strip. */
const ReadOnlyStrip = ({ children }: CartLineStripProps) => <>{children((content) => content)}</>;

/** WCPOS v2's `− n of unpaid +` stepper (tender/unit-stepper.tsx), the one Cart's `picker` draws in each pickable line's
 * quantity cell, with what the picked units add under it. An app cart built on CartPanel and CartLine passes it as
 * CartLine's `quantitySlot` (with `picking`), with the same `picker` object Cart takes. */
export function PickStepper({ picker, id, name, unpaid, currency }: { picker: NonNullable<Parameters<typeof Cart>[0]['picker']>;
  id: string; name: string; unpaid: number; currency: string }) {
  const t = useT();
  const formatMoney = useFormatMoney();
  const units = picker.picked[id] ?? 0;
  const button = 'rounded-md border border-border bg-card px-3 py-2 min-h-11 min-w-11 items-center justify-center';
  return <View className="items-center gap-1">
    <View className="flex-row items-center gap-2">
      <Pressable accessibilityRole="button" accessibilityLabel={t('pos_checkout.pick_fewer', { name })} testID={`cart-line-${id}-pick-minus`}
        disabled={units <= 0} onPress={() => picker.onPick(id, units - 1)} className={button}><Text className="text-center text-foreground">−</Text></Pressable>
      <Text testID={`cart-line-${id}-pick-units`} className="tabular-nums text-foreground">{t('pos_checkout.n_of_units', { n: units, total: unpaid })}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={t('pos_checkout.pick_more', { name })} testID={`cart-line-${id}-pick-plus`}
        disabled={units >= unpaid} onPress={() => picker.onPick(id, Math.min(units + 1, unpaid))} className={button}><Text className="text-center text-foreground">+</Text></Pressable>
    </View>
    {units > 0 ? <Text testID={`cart-line-${id}-pick-amount`} className="font-semibold tabular-nums text-foreground">
      {formatMoney({ amount: picker.unitMinor(id, units), currency }) ?? '—'}</Text> : null}
  </View>;
}
