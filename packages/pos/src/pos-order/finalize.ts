import { minorUnitDigits, ORDER_LINE_SKU_MAX, ORDER_META_KEY_MAX, ORDER_NAME_MAX, ORDER_NOTE_MAX, ORDER_TAX_ID_TYPE_MAX, ORDER_TAX_ID_VALUE_MAX, type CustomerAddress, type OrderAddress, type ServerCapabilities, type TaxRounding,
  ORDER_TAX_EXEMPT_REASON_MAX, ORDER_TAX_EXEMPT_CERTIFICATE_MAX, defaultPaymentMethods, type PaymentMethodDescriptor, type woocommerceTax } from '@tallyui/core';
import { chargeOrderModeMinor, holdsCoupon } from '../order/order-builder';
import { isReturnQuantity, isWireQuantity } from '../order/quantity';
import { saleAddresses } from '../order/sale-addresses';
import { cleanTaxIds, TAX_IDS_INVALID } from '../order/tax-ids';
import { isTakenAt } from '../order/taken-at';
import type { ChargeLine, Order, SentOrder } from '../order/types';
import { countsTowardPaid, legCaptureMode, legStatus } from '../tender/payment-legs';
import { DEFAULT_TAX_ROUNDING, taxLinesByRate } from '../tax/exact';
import { taxedLinesFor } from '../tax/taxed-lines';
import { outboxLogger } from '../outbox/logger';
import { cutText, DECIMAL_QUANTITY_ORDER_CREATE_VERSION, PAYLOAD_STRING_MAX, REVISION_MAX, sendable, sendsTaxExemptReason, TAX_EXEMPT_REASON_ORDER_CREATE_VERSION, UnsupportedOrderVersionError } from './command';
import type { PosOrder, PosOrderLocalWarning, PosOrderReleasedPayment, PosOrderPayment } from './types';
import { payBackOwedMinor, payBackPlan, type PayBackCut } from './pay-back';
import { isUuid, uuidv7 } from './uuidv7';
import { markOtherSession } from './other-session';

export interface FinalizeOptions {
  /** The methods the till offers (uvp): which legs may be paid back. Absent is defaultPaymentMethods(). */
  paymentMethods?: readonly PaymentMethodDescriptor[];
  localWarnings?: PosOrderLocalWarning[];
  releasedPayments?: readonly PosOrderReleasedPayment[];
  registerId?: string;
  // No `sessionId`: `stampSession` is the only way to set a sale's session, because it checks the
  // session is live. Tests and migrations that need a stamped order spread `{ ...order, sessionId }`.
  cashierRef?: string;
  cashierCheckId?: string;
  now?: Date;
  /** Tests only: replaces uuidv7. Every id it returns must be at most 255 characters with no NUL (order.create's bound). */
  newId?: () => string;
  /** The record id a pushed sale's store order is keyed by (WOO-ORDER-PAY 3d); absent, `newId` mints it. Must be a uuid. */
  recordId?: string;
  /** Builds the zero-payment form 3d's push sends; never recorded or sent through the outbox. */
  forPush?: true;
  /** The store's `order.create` capability (ADR-062); `undefined` is treated as 1. */
  capabilities?: ServerCapabilities;
  /** The address the sale's tax context matched (#722, `saleTaxContexts`). A customer's billing or shipping address stores
   *  `taxAddress`; the base, or absent, stores none. The customer's non-empty addresses are stored on every order, sent at
   *  order.create 8 with `taxAddress` and at 11 without it (ADR-086 d2, amended 2026-11-19). */
  taxLocation?: woocommerceTax.ResolvedTaxLocation;
}

/** OrderAddress's keys: a CustomerAddress without its email (#722). */
const ORDER_ADDRESS_KEYS = ['firstName', 'lastName', 'company', 'address1', 'address2', 'city', 'state', 'postcode', 'country', 'phone'] as const;

/** A customer's address as order.create 8 carries it: the ten keys, non-empty strings only; undefined when none is. */
function orderAddress(address: CustomerAddress | undefined): OrderAddress | undefined {
  const entries = ORDER_ADDRESS_KEYS.flatMap((key) => typeof address?.[key] === 'string' && address[key] ? [[key, address[key]]] : []);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

// Front desk 2026-11-21 (Q-B1): an after-close sale keeps the payments its closed session's closure counted.
export const AFTER_CLOSE_PAYMENTS_CHANGED = 'This sale was counted in a closed register. Its payments must stay as that closure counted them.';
/** @deprecated No longer thrown: D1 PR 2b-lift (16 Dec 2026) lets a part-quantity sale take coupons. Kept so hosts' error tables keep their entry. */
export const PART_QUANTITY_COUPONS = 'A sale with a part quantity can’t take a coupon yet. Remove the coupon, or make every quantity a whole number.';

type TaxedRow = { taxLines: ReadonlyArray<{ code?: string; ratePpm: number; taxMicros: string }> };
type Charge = Pick<ChargeLine, 'totalMinor' | 'taxLines'>;
/** The same tax lines, by index: code, rate and tax. */
export const sameTaxes = (a: TaxedRow, b: TaxedRow) => a.taxLines.length === b.taxLines.length
  && a.taxLines.every((tax, i) => tax.code === b.taxLines[i].code && tax.ratePpm === b.taxLines[i].ratePpm && tax.taxMicros === b.taxLines[i].taxMicros);
/** The same fee or shipping lines, by index: total and tax lines. */
export const sameCharges = (a: readonly Charge[] = [], b: readonly Charge[] = []) => a.length === b.length
  && a.every((charge, i) => charge.totalMinor === b[i].totalMinor && sameTaxes(charge, b[i]));

/** A line name in a refusal message: 60 UTF-16 units of it plus '…' at most, so a cashier-facing message stays short. */
export const MESSAGE_NAME_MAX = 61;

/** A charge as stored: in the order's mode, with the cashier's differing mode kept separately outside WooCommerce rounding.
 *  A converted generic charge keeps its display row, so the payload equals the display (core fiscal-figures.ts). */
function storedCharge<C extends ChargeLine>(charge: C, pricesIncludeTax: boolean, displayMinor: number | undefined,
  keep: { chargeTaxMode?: boolean; granularity?: TaxRounding['granularity'] }, twin?: ChargeLine): C {
  if (twin?.amountIncludesTax !== undefined && twin.amountIncludesTax !== pricesIncludeTax) {
    charge = { ...charge, taxedEntry: { amountMinor: twin.amountMinor, amountIncludesTax: twin.amountIncludesTax } };
  }
  const { amountIncludesTax, percent: _percent, exemptMinor: _exemptMinor, ...rest } = charge;
  if (amountIncludesTax === undefined && _percent === undefined) return rest as C;
  const amountMinor = charge.totalMinor === undefined && displayMinor !== undefined ? displayMinor : chargeOrderModeMinor(charge, pricesIncludeTax);
  return { ...rest, amountMinor, ...(charge.totalMinor === undefined ? { netMinor: amountMinor } : {}),
    ...(amountIncludesTax !== undefined && amountIncludesTax !== pricesIncludeTax && keep.granularity !== 'woocommerce'
      ? { entered: { amountMinor: charge.amountMinor, amountIncludesTax, ...(keep.chargeTaxMode === true ? { sent: true } : {}) } } : {}) } as C;
}

/** The receipt shows the order as it was stored and sent (Front desk, 2026-09-29);
 *  the tax IDs are the stored, cleaned copy, so the first print matches every reprint. */
export function withSentForm(order: Order, posOrder: PosOrder): SentOrder {
  const customer: SentOrder['customer'] = order.customer && { ...order.customer };
  const keep = { granularity: order.taxRounding?.granularity };
  if (customer && posOrder.customer?.email === undefined) delete customer.email;
  if (customer && posOrder.customer?.id === undefined) delete customer.id;
  if (customer && posOrder.customer?.taxIds) customer.taxIds = posOrder.customer.taxIds.map((taxId) => ({ ...taxId }));
  else if (customer) delete customer.taxIds;
  if (customer && posOrder.customer?.taxIdSource === undefined) delete customer.taxIdSource;
  const { exemptedFrom: _exemptedFrom, taxExemptReason: _taxExemptReason, ...sent } = order;
  const twin = order.taxExempt === true ? _exemptedFrom : undefined;
  return { ...sent, customer, note: posOrder.note ?? order.note,
    ...(posOrder.taxExemptReason !== undefined ? { taxExemptReason: posOrder.taxExemptReason } : {}),
    lineItems: order.lineItems.map((line, i) => ({ ...line, name: posOrder.lines[i].name })),
    ...(order.fees ? { fees: order.fees.map((fee, i) => ({ ...storedCharge(fee, order.pricesIncludeTax, order.display.fees?.[i]?.amountMinor, keep, twin?.fees?.[i]), name: posOrder.fees![i].name })) } : {}),
    ...(order.shipping ? { shipping: order.shipping.map((charge, i) => ({ ...storedCharge(charge, order.pricesIncludeTax, order.display.shipping?.[i]?.amountMinor, keep, twin?.shipping?.[i]),
      name: posOrder.shipping![i].name })) } : {}),
    display: posOrder.display ? { ...order.display,
      ...(order.display.fees ? { fees: order.display.fees.map((row, i) => ({ ...row, name: posOrder.display!.fees![i].name })) } : {}),
      ...(order.display.shipping ? { shipping: order.display.shipping.map((row, i) => ({ ...row, name: posOrder.display!.shipping![i].name })) } : {}),
      lines: order.display.lines.map((line, i) => ({ ...line,
        discounts: line.discounts.map((discount, j) => ({ ...discount, label: posOrder.display!.lines[i].discounts[j].label })),
      })),
    } : order.display,
  };
}

/** Bounds apply when the sent form is frozen; the outbox freezes older tills' stored orders before their first send. */
export function freezeSentForm(order: PosOrder): PosOrder {
  let changed = false;
  const note = order.note === undefined ? undefined : cutText(order.note, ORDER_NOTE_MAX);
  changed ||= note !== order.note;
  const lines = order.lines.map((line) => {
    const name = cutText(line.name, ORDER_NAME_MAX);
    const sku = cutText(line.sku, ORDER_LINE_SKU_MAX);
    const catalogueSku = line.catalogueSku === undefined ? undefined : cutText(line.catalogueSku, ORDER_LINE_SKU_MAX);
    changed ||= name !== line.name || sku !== line.sku || catalogueSku !== line.catalogueSku;
    const custom = line.custom && { ...line.custom, name: cutText(line.custom.name, ORDER_NAME_MAX) };
    changed ||= custom !== undefined && custom.name !== line.custom!.name;
    return { ...line, name, sku, ...(catalogueSku !== undefined ? { catalogueSku } : {}), ...(custom ? { custom } : {}) };
  });
  const charges = { fees: order.fees, shipping: order.shipping };
  for (const field of ['fees', 'shipping'] as const) if (charges[field]) charges[field] = charges[field]!.map((charge) => {
    const name = cutText(charge.name, ORDER_NAME_MAX);
    changed ||= name !== charge.name;
    return { ...charge, name };
  });
  const display = order.display && { ...order.display, lines: order.display.lines.map((line) => ({ ...line,
    discounts: line.discounts.map((discount) => {
      if (discount.label === undefined) return discount;
      const label = cutText(discount.label, PAYLOAD_STRING_MAX);
      changed ||= label !== discount.label;
      return { ...discount, label };
    }),
  })) };
  for (const field of ['fees', 'shipping'] as const) if (display?.[field]) display[field] = display[field]!.map((row) => {
    const name = cutText(row.name, ORDER_NAME_MAX);
    changed ||= name !== row.name;
    return { ...row, name };
  });
  const payments = order.payments.map((payment) => {
    if (payment.reference === undefined) return payment;
    const reference = cutText(payment.reference, PAYLOAD_STRING_MAX);
    changed ||= reference !== payment.reference;
    return { ...payment, reference };
  });
  const customer = order.customer && { ...order.customer };
  for (const kind of ['billing', 'shipping'] as const) if (customer?.[kind]) {
    const address: OrderAddress = Object.fromEntries(Object.entries(customer[kind]).map(([key, value]) => [key, cutText(value, PAYLOAD_STRING_MAX)]));
    changed ||= Object.entries(address).some(([key, value]) => value !== customer[kind]![key as keyof OrderAddress]);
    customer[kind] = address;
  }
  // Version 12 (ADR-092): tax ids and meta are cut to their bounds like the other text.
  if (customer?.taxIds) customer.taxIds = customer.taxIds.map((taxId) => {
    const cut = { ...taxId, type: cutText(taxId.type, ORDER_TAX_ID_TYPE_MAX), value: cutText(taxId.value, ORDER_TAX_ID_VALUE_MAX),
      ...(taxId.label !== undefined ? { label: cutText(taxId.label, PAYLOAD_STRING_MAX) } : {}) };
    changed ||= cut.type !== taxId.type || cut.value !== taxId.value || cut.label !== taxId.label;
    return cut;
  });
  const meta = order.meta?.map((entry) => {
    const cut = { key: cutText(entry.key, ORDER_META_KEY_MAX), value: cutText(entry.value, ORDER_NOTE_MAX) };
    changed ||= cut.key !== entry.key || cut.value !== entry.value;
    return cut;
  });
  const localWarnings = [...(order.localWarnings ?? [])];
  for (const [field, max] of [['email', 254], ['id', 64]] as const) {
    if (customer && field in customer && !sendable(customer[field], max)) {
      delete customer[field]; changed = true;
      if (!localWarnings.some((warning) => warning.code === 'customer_omitted' && warning.field === field)) localWarnings.push({ code: 'customer_omitted', field });
    }
  }
  return changed ? { ...order, lines, payments, customer, ...(note !== undefined ? { note } : {}), ...(charges.fees ? { fees: charges.fees } : {}),
    ...(charges.shipping ? { shipping: charges.shipping } : {}), ...(display ? { display } : {}), ...(meta ? { meta } : {}), ...(localWarnings.length ? { localWarnings } : {}) } : order;
}

/**
 * Why a reference the till passes through without minting would fail order.create's shape check
 * (over PAYLOAD_STRING_MAX, or a NUL), or null; `label` names it for the cashier. `useSale` also
 * checks its options and an entered payment reference with it.
 */
export function referenceError(label: string, value: string | undefined): string | null {
  const reason = referenceReason(value);
  return reason === 'long' ? `${label} is too long (max ${PAYLOAD_STRING_MAX} characters)`
    : reason === 'nul' ? `${label} contains a NUL character` : null;
}

/** referenceError's rule as a reason: 'long' (over PAYLOAD_STRING_MAX), 'nul', or null when finalize accepts the value. */
export function referenceReason(value: string | undefined): 'long' | 'nul' | null {
  if (value === undefined) return null;
  if (value.length > PAYLOAD_STRING_MAX) return 'long';
  return value.includes('\u0000') ? 'nul' : null;
}

/**
 * True when an after-close order (one carrying `afterClose`) no longer matches what its closure counted; false without
 * `afterClose`. It finalizes with the legs, fees, shipping and tax the closure counted, at the legs' sum, so it gives
 * no change (a removed fee or shipping line would), and no new leg of the same amount finalizes uncounted.
 */
export function afterCloseChanged(order: Order): boolean {
  const { afterClose } = order;
  return !!afterClose && (order.payments.length !== afterClose.payments.length || order.payments.some((payment, i) =>
    payment.id !== afterClose.payments[i].id
    || payment.method !== afterClose.payments[i].method || payment.amountMinor !== afterClose.payments[i].amountMinor)
    || order.totalMinor !== afterClose.payments.reduce((sum, payment) => sum + payment.amountMinor, 0)
    || order.taxMinor !== afterClose.taxMinor || !sameCharges(order.fees, afterClose.fees) || !sameCharges(order.shipping, afterClose.shipping));
}

function freezeTaxExemptReason(reason: Order['taxExemptReason']): PosOrder['taxExemptReason'] {
  if (!reason) return undefined;
  const text = cutText(reason.text.replaceAll('\u0000', '').trim(), ORDER_TAX_EXEMPT_REASON_MAX);
  if (!text) return undefined;
  const certificateId = reason.certificateId === undefined ? undefined
    : cutText(reason.certificateId.replaceAll('\u0000', '').trim(), ORDER_TAX_EXEMPT_CERTIFICATE_MAX);
  return { text, ...(certificateId ? { certificateId } : {}) };
}

function changeParts(order: Order) {
  const reopened = order.storeOrder !== undefined;
  const lockedMinor = order.payments.reduce((sum, p) => sum + (p.locked ? p.amountMinor : 0), 0);
  const heldByStore = reopened && lockedMinor >= order.totalMinor;
  const owedMinor = payBackOwedMinor(order), payBack = owedMinor > 0;
  const change = heldByStore ? 0 : order.paidMinor - order.totalMinor - owedMinor;
  const cash = order.payments.reduce((sum, p) => sum + (p.method === 'cash' && !p.locked && p.tenderedMinor === undefined ? p.amountMinor : 0), 0);
  return { reopened, lockedMinor, heldByStore, payBack, change, cash };
}
export function changeOverCash(order: Order): number {
  const { change, cash } = changeParts(order);
  return Math.max(0, change - cash);
}

/**
 * Turns a fully paid builder Order into a pending PosOrder without mutating it. The PosOrder holds the sent form,
 * frozen: line names are cut to ORDER_NAME_MAX and v3 discount labels to PAYLOAD_STRING_MAX, both with NUL stripped (`cutText`), and a
 * customer email or id the shape check would refuse is left out, so `toOrderCreateEnvelope` sends it unchanged.
 */
export function finalizeOrder(order: Order, options: FinalizeOptions = {}): PosOrder {
  const { afterClose } = order;
  if (afterCloseChanged(order)) throw new Error(AFTER_CLOSE_PAYMENTS_CHANGED);
  // An after-close sale keeps its original register; the till finalizing it now is not where it was taken.
  const registerId = afterClose ? afterClose.registerId : options.registerId;
  if ((order.fees?.length || order.shipping?.length || order.lineItems.some((line) => line.custom))
    && (options.capabilities?.orderCreate ?? 1) < 5) {
    throw new Error("finalize: fees, shipping and custom lines need the store to accept order.create version 5; update the store's TallyUI plugin");
  }
  if (order.storeOrder && (options.capabilities?.orderCreate ?? 1) < 5) throw new Error("finalize: a reopened store order needs the store to accept order.create version 5; update the store's TallyUI plugin");
  if (order.coupons?.some((coupon) => !coupon.carried) && (options.capabilities?.orderCreate ?? 1) < 6) {
    throw new Error("finalize: coupons need the store to accept order.create version 6; update the store's TallyUI plugin");
  }
  if (order.coupons?.some((coupon) => coupon.carried) && (options.capabilities?.orderCreate ?? 1) < 4) {
    throw new Error("finalize: a carried coupon needs the store to accept order.create version 4; update the store's TallyUI plugin");
  }
  if (order.couponPricesStale) {
    throw new Error("finalize: the coupons' prices are out of date; price the coupons again before finalizing");
  }
  if (order.lineItems.some((line) => line.anyAttributes?.length) && (options.capabilities?.orderCreate ?? 1) < 6) {
    throw new Error("finalize: picked options need the store to accept order.create version 6; update the store's TallyUI plugin");
  }
  if (order.cashRoundings?.length && options.capabilities?.cashRounding !== true) {
    throw new Error('finalize: cash rounding needs a store whose connector declares the cashRounding capability');
  }
  const returned = order.lineItems.filter((line) => line.quantity < 0);
  if (returned.length) {
    if (options.capabilities?.returnLines !== true) throw new Error('finalize: a returned item needs a store whose connector declares the returnLines capability');
    if (returned.some((line) => !isReturnQuantity(line.quantity))) throw new Error('finalize: a returned item needs a whole quantity');
    if (returned.some((line) => line.unitPriceMinor < 0)) throw new Error('finalize: a returned item cannot have a negative price');
    if (holdsCoupon(order)) throw new Error('finalize: a sale cannot hold both a returned item and a coupon');
    if (order.totalMinor < 0) throw new Error('finalize: a sale with a returned item cannot total less than zero');
  }
  if (order.lineItems.some((line) => !Number.isInteger(line.quantity))) {
    const supported = options.capabilities?.orderCreate ?? 1;
    if (options.capabilities?.decimalQuantity !== 1 || supported < DECIMAL_QUANTITY_ORDER_CREATE_VERSION) {
      throw new UnsupportedOrderVersionError(DECIMAL_QUANTITY_ORDER_CREATE_VERSION, supported);
    }
    if (order.lineItems.some((line) => !Number.isInteger(line.quantity) && !isWireQuantity(line.quantity))) {
      throw new Error('finalize: a part quantity must have at most six decimal places');
    }
  }
  const taxExemptReason = freezeTaxExemptReason(order.taxExemptReason);
  if (taxExemptReason && !order.taxExempt) throw new Error('finalize: a tax-exempt reason needs a tax-exempt sale');
  /** Before the sale is committed:
   * - finalize refuses with the capability message;
   * - an exempt sale with a coupon also requires the taxExemptCoupons capability;
   * - `useSale` stops saving and shows it as `saleError` (existing path, `packages/pos/src/sale/use-sale.ts` around line 1100);
   * - the sale stays open on screen with its taken payments, and nothing is written.
   * After commit, a refused push (the capability dropped between sale and push):
   * - the order is kept with every payment and listed in Needs attention as "Not accepted", with the `invalid_payload` sentence and Retry;
   * - the drawer still expects its cash;
   * - Retry sends it again once the store declares the capability;
   * - nothing is dropped or re-taxed silently. */
  if (order.taxExempt) {
    if (order.storeOrder) throw new Error('finalize: a reopened store order cannot be made tax exempt');
    if (order.pricesIncludeTax) throw new Error('finalize: tax exemption is not available on a prices-include-tax store');
    if (order.lineItems.some(line => line.priceTaxModeConverted)) throw new Error('finalize: a tax-exempt sale cannot carry a line priced in the other tax mode');
    if (options.capabilities?.taxExempt !== true) throw new Error('finalize: a tax-exempt sale needs a store whose connector declares the taxExempt capability');
    if (order.coupons?.length && options.capabilities?.taxExemptCoupons !== true) throw new Error('finalize: a tax-exempt sale with a coupon needs a store whose connector declares the taxExemptCoupons capability');
    const { taxExemptReason: capability, orderCreate } = options.capabilities;
    if (capability === 'required' && orderCreate < TAX_EXEMPT_REASON_ORDER_CREATE_VERSION) {
      throw new UnsupportedOrderVersionError(TAX_EXEMPT_REASON_ORDER_CREATE_VERSION, orderCreate);
    }
    if (taxExemptReason && capability === undefined) throw new Error('finalize: a tax-exempt reason needs a store whose connector declares the taxExemptReason capability');
    if (!taxExemptReason && capability === 'required') throw new Error('finalize: a tax-exempt sale needs a reason on this store');
    if (order.taxMinor !== 0 || order.display.taxMinor !== 0
      || [order.lineItems, order.fees, order.shipping].some(rows => rows?.some(row => BigInt(row.taxMicros) !== 0n))
      || order.coupons?.some(coupon => coupon.discountTaxMinor !== 0 || coupon.lines?.some(line => line.discountTaxMinor !== 0))) {
      throw new Error('finalize: a tax-exempt sale must carry no tax');
    }
  }
  if (!order.lineItems.length) throw new Error('finalize: no lines');
  // Defence in depth: the builder already clamps every discount to >= 0, so this should never fire.
  if (order.discountMinor < 0
    || order.lineItems.some((line) => line.discountMinor < 0)
    || order.discounts.some((d) => d.amountMinor < 0)) {
    throw new Error('finalize: negative discount');
  }
  // An old plugin would reject or mis-apply a version-2 payload; this guard rejects a discount only when the store can't take it yet (ADR-062).
  // Checked as "any non-zero" rather than "> 0": defence in depth, since the builder already clamps every
  // discount to >= 0, so a negative amountMinor should never reach here.
  const hasDiscount = order.discountMinor !== 0
    || order.lineItems.some((line) => line.discountMinor !== 0)
    || order.discounts.some((d) => d.amountMinor !== 0);
  if (hasDiscount && (options.capabilities?.orderCreate ?? 1) < 2) {
    throw new Error('finalize: discounts are not supported by the server yet (order.create v2)');
  }
  if (options.forPush === true && order.payments.length > 0) throw new Error('finalize: the push form takes no payments');
  for (const payment of order.payments) {
    if (payment.method !== 'cash' && payment.method !== 'external') {
      throw new Error(`finalize: unsupported payment method ${payment.method}`);
    }
    if (legStatus(payment) !== 'captured') throw new Error(`finalize: the ${payment.method} payment is ${legStatus(payment)}, not captured`);
    if (payment.captureMode === 'server' && !isUuid(payment.id)) throw new Error('finalize: a server-capture payment needs a UUID id');
  }
  // A reopened sale's store ids (ADR-090 D7c5), checked before any id is minted: a dropped or bent id makes the store
  // take a kept line or a captured payment as new. Gate 1 is core's id rule, gate 3 its uniqueness rule.
  const { reopened, lockedMinor, heldByStore, payBack, change: initialChange, cash } = changeParts(order);
  const storeLineIds = [...order.lineItems, ...(order.fees ?? []), ...(order.shipping ?? [])]
    .flatMap((item) => item.storeLineId !== undefined ? [item.storeLineId] : []);
  const storePaymentIds = order.payments.flatMap((payment) => payment.storePaymentId !== undefined ? [payment.storePaymentId] : []);
  if (!reopened && (storeLineIds.length || storePaymentIds.length || order.payments.some((payment) => payment.locked))) {
    throw new Error('finalize: a store id on a sale that reopened no store order');
  }
  if (order.storeOrder && (![order.storeOrder.id, ...storeLineIds, ...storePaymentIds].every((value) => sendable(value, 64))
    || !sendable(order.storeOrder.revision, REVISION_MAX))) {
    throw new Error('finalize: the reopened order carries a store id the store would refuse');
  }
  if (reopened && (new Set(storeLineIds).size !== storeLineIds.length || new Set(storePaymentIds).size !== storePaymentIds.length)) {
    throw new Error('finalize: the reopened order carries a store id twice');
  }
  if (order.payments.some((payment) => (payment.storePaymentId !== undefined) !== (payment.locked === true)
    || (payment.locked && payment.method !== 'external'))) {
    throw new Error('finalize: a payment the store already holds must be locked, external and carry its store id');
  }
  // Desk Q6: once the store's own legs cover the new total, the sale completes as refund-due and takes nothing here.
  if (heldByStore && order.payments.some((p) => !p.locked)) {
    throw new Error('finalize: the store already holds the new total; remove the payments taken here');
  }
  const refundDue = heldByStore ? lockedMinor - order.totalMinor : 0;
  if (options.forPush !== true && order.paidMinor < order.totalMinor) throw new Error('finalize: underpaid');
  let cuts: PayBackCut[] = [];
  if (payBack) {
    // An unknown_variant pay-back needs every payment in one session; the other codes also pay back on a host without sessions.
    const sessions = new Set(order.payments.filter(countsTowardPaid).map((leg) => leg.sessionId || undefined));
    if (order.reopenedFor !== 'unknown_variant') sessions.delete(undefined);
    if (sessions.size > 1 || sessions.has(undefined)) throw new Error('finalize: a pay-back leg is not in one session');
    const plan = payBackPlan(order, options.paymentMethods ?? defaultPaymentMethods());
    if (plan && 'refusal' in plan) throw new Error(`finalize: pay-back refused (${plan.refusal})`);
    cuts = plan?.cuts ?? [];
  }
  let change = initialChange;
  // Change beside a pay-back is always the whole of the new cash (`payBackOwedMinor`), which would be sent as a payment of 0.
  if (change > cash || (payBack && change > 0)) throw new Error('finalize: change exceeds cash');
  // Refused before any id is minted, so such a value never reaches the stored order or the outbox.
  // v3 also sends each line discount's id and each tax code (as taxByRate's codes); an id is never clamped.
  const v3 = (options.capabilities?.orderCreate ?? 1) >= 3;
  const references: Array<[string, string | undefined]> = [['registerId', registerId], ['cashierRef', options.cashierRef],
    ['cashierCheckId', options.cashierCheckId],
    ...order.lineItems.flatMap((line, i): Array<[string, string | undefined]> => {
      const name = `"${cutText(line.name, MESSAGE_NAME_MAX)}"`;
      return [line.variantId !== undefined ? [`${name}: the variant id`, line.variantId] : [`${name}: the product id`, line.productId],
        ...(v3 ? order.display.lines[i]?.discounts ?? [] : []).map((d): [string, string] => [`${name}: the discount id`, d.discountId]),
        ...(v3 ? line.taxLines : []).map((tax): [string, string | undefined] => [`${name}: the tax code`, tax.code])];
    }),
    ...order.payments.map((payment): [string, string | undefined] => [`the ${payment.method} payment's reference`, payment.reference])];
  for (const [field, value] of references) {
    const message = referenceError(field, value);
    if (message) throw new Error(`finalize: ${message}`);
  }
  const newId = options.newId ?? uuidv7;
  if (options.recordId !== undefined && !isUuid(options.recordId)) throw new Error('finalize: recordId must be a uuid');
  const id = options.recordId ?? newId();
  const twin = order.taxExempt === true ? order.exemptedFrom : undefined;
  const lines: PosOrder['lines'] = order.lineItems.map((line, index) => ({
    id: newId(), ...(line.storeLineId !== undefined ? { storeLineId: line.storeLineId } : {}), productId: line.productId,
    ...(line.variantId !== undefined ? { variantId: line.variantId } : {}),
    ...(line.custom ? { custom: { name: line.name, ...(line.sku ? { sku: line.sku } : {}),
      ...(line.taxClass !== undefined ? { taxClass: line.taxClass } : {}), taxStatus: line.taxStatus ?? 'taxable',
      ...(line.virtual ? { virtual: true } : {}), ...(line.downloadable ? { downloadable: true } : {}) } } : {}),
    ...(line.taxStatus !== undefined ? { taxStatus: line.taxStatus } : {}),
    name: line.name, sku: line.sku, ...(line.catalogueSku !== undefined && !line.custom ? { catalogueSku: line.catalogueSku } : {}),
    quantity: line.quantity, unitPriceMinor: line.unitPriceMinor, ...(line.typedPrice && !line.custom ? { typedPrice: true as const } : {}),
    ...(line.attributes && Object.keys(line.attributes).length ? { attributes: { ...line.attributes } } : {}),
    ...(line.anyAttributes?.length ? { anyAttributes: [...line.anyAttributes] } : {}),
    ...(line.regularUnitPriceMinor !== undefined ? { regularUnitPriceMinor: line.regularUnitPriceMinor } : {}),
    discountMinor: line.discountMinor, netMinor: line.netMinor,
    ...(order.taxRounding?.granularity === 'woocommerce' ? { netMicros: line.netMicros } : {}),
    taxLines: line.taxLines.map((tax) => ({ ...tax })),
    ...(twin && order.taxRounding?.granularity !== 'woocommerce' ? {
      taxedRates: twin.lineItems[index].taxLines.map(({ code, ratePpm }) => ({ ...(code !== undefined ? { code } : {}), ratePpm })),
    } : {}),
    ...(line.priceTaxModeConverted ? { taxInclusive: line.taxInclusive } : {}),
  }));
  const keep = { chargeTaxMode: options.capabilities?.chargeTaxMode, granularity: order.taxRounding?.granularity };
  const fees = order.fees?.map((charge, i) => ({ ...storedCharge(charge, order.pricesIncludeTax, order.display.fees?.[i]?.amountMinor, keep, twin?.fees?.[i]), id: newId(), taxLines: charge.taxLines.map((tax) => ({ ...tax })) }));
  const shipping = order.shipping?.map((charge, i) => ({ ...storedCharge(charge, order.pricesIncludeTax, order.display.shipping?.[i]?.amountMinor, keep, twin?.shipping?.[i]), id: newId(), taxLines: charge.taxLines.map((tax) => ({ ...tax })) }));
  // Keep the UUID assigned at tender, minting one only for a builder or older draft's local id.
  const payments: PosOrderPayment[] = order.payments.map((payment) => ({
    id: isUuid(payment.id) ? payment.id : newId(), ...(payment.storePaymentId !== undefined ? { storePaymentId: payment.storePaymentId } : {}),
    method: payment.method as PosOrderPayment['method'],
    ...(payment.methodId !== undefined && sendable(payment.methodId, 64) ? { methodId: payment.methodId } : {}),
    amountMinor: payment.amountMinor,
    ...(payment.tenderedMinor !== undefined ? { tenderedMinor: payment.tenderedMinor } : {}),
    ...(payment.changeMinor !== undefined ? { changeMinor: payment.changeMinor } : {}),
    ...(payment.reference !== undefined ? { reference: payment.reference } : {}),
    ...(isTakenAt(payment.takenAt) ? { takenAt: payment.takenAt } : {}),
    ...(payment.sessionId !== undefined ? { sessionId: payment.sessionId } : {}),
    ...(payment.noSessionRegisterId !== undefined ? { noSessionRegisterId: payment.noSessionRegisterId } : {}),
    // Decided once, for a store that can be told. A reopened payment that has the fact keeps it and the capability is not asked
    // again: a closure may have left it out already, and the store must hear the same.
    ...(payment.noSessionRegisterId !== undefined && payment.sessionId === undefined && isTakenAt(payment.takenAt)
      && (options.capabilities?.paymentWithoutSession === 1 || payment.sentWithoutSession)
      ? { sentWithoutSession: true as const, ...(payment.soldInSessionIds?.length ? { soldInSessionIds: [...payment.soldInSessionIds] } : {}) } : {}),
    ...(payment.captureMode === 'server' ? { captureMode: 'server', ...(typeof payment.paymentIntentId === 'string' && payment.paymentIntentId.length >= 1 && payment.paymentIntentId.length <= 255 && !payment.paymentIntentId.includes('\u0000') ? { paymentIntentId: payment.paymentIntentId } : {}) } : {}),
    // Any other mode a reader took it with is kept, so its method is not changed by hand (`tenderCorrectionBlock`). `reopen.ts` does
    // not carry it back: `useSale` does not restore a draft with a `device` payment, so after a reload the reopened sale would be
    // among the parked sales instead of in the cart.
    ...(!['server', 'manual'].includes(legCaptureMode(payment.captureMode) ?? 'manual') ? { captureMode: legCaptureMode(payment.captureMode) } : {}),
  }));
  for (const cut of cuts) {
    const index = order.payments.findIndex((leg) => leg.id === cut.paymentId);
    const payment = payments[index];
    payment.amountMinor -= cut.minor;
    if (payment.method === 'cash' && order.payments[index].tenderedMinor !== undefined) payment.changeMinor = (payment.changeMinor ?? 0) + cut.minor;
    payment.paidBackMinor = cut.minor;
    payment.paidBackKind = cut.kind;
  }
  // A warning naming a payment the order no longer has is dropped and logged, never thrown: this runs at sale completion.
  const localWarnings = options.localWarnings?.flatMap((warning): PosOrderLocalWarning[] => {
    if (warning.code !== 'payment_reference_dropped') return [{ ...warning }];
    const index = order.payments.findIndex((payment) => payment.id === warning.paymentId);
    if (index === -1) {
      try {
        outboxLogger.warn('finalize: dropped a localWarnings entry naming an unknown payment', { orderId: id, paymentId: warning.paymentId });
      } catch { /* a failing sink must never fail the sale */ }
      return [];
    }
    return [{ ...warning, paymentId: payments[index].id }];
  });
  for (let i = payments.length - 1; i >= 0; i--) {
    const payment = payments[i];
    if (payment.method !== 'cash' || order.payments[i].tenderedMinor !== undefined) continue;
    payment.tenderedMinor = payment.amountMinor;
    payment.changeMinor = Math.min(change, payment.tenderedMinor);
    payment.amountMinor -= payment.changeMinor;
    change -= payment.changeMinor;
  }
  // A reopened sale's refund due is the locked legs beyond the new total (desk Q4); a till sale's is 0.
  if (options.forPush !== true && payments.reduce((sum, p) => sum + p.amountMinor, 0) - refundDue !== order.totalMinor) {
    throw new Error('finalize: payments do not reconcile');
  }
  const refundDueMinor = cuts.reduce((sum, cut) => sum + cut.minor, 0);
  if (payBack && payments.reduce((sum, leg) => sum + (leg.paidBackMinor ?? 0), 0) !== refundDueMinor) throw new Error('finalize: pay-back does not reconcile');
  let display: PosOrder['display'];
  let taxByRate: PosOrder['taxByRate'];
  if ((options.capabilities?.orderCreate ?? 1) >= 3) {
    if (order.display.lines.length !== order.lineItems.length
      || order.display.lines.some((line, i) => line.lineId !== order.lineItems[i].id)) {
      throw new Error('finalize: display lines do not match the order lines');
    }
    display = { currency: order.currency, exponent: minorUnitDigits(order.currency), ...order.display,
      ...(fees?.length ? { fees: order.display.fees!.map((row, i) => ({ ...row, id: fees[i].id })) } : {}),
      ...(shipping?.length ? { shipping: order.display.shipping!.map((row, i) => ({ ...row, id: shipping[i].id })) } : {}),
      lines: order.display.lines.map((line, i) => ({
        lineId: lines[i].id, amountMinor: line.amountMinor,
        discounts: line.discounts.map(({ discountId, label, amountMinor }) => ({
          discountId, ...(label !== undefined ? { label } : {}), amountMinor,
        })),
      })),
    };
    const taxedLines = taxedLinesFor(order.lineItems, [...(order.fees ?? []), ...(order.shipping ?? [])], order.pricesIncludeTax, order.taxRounding);
    taxByRate = taxLinesByRate(taxedLines, order.taxMinor, undefined, order.taxRounding).map(({ ratePpm, code, netMinor, amountMinor }) => ({
      ratePpm, ...(code !== undefined ? { code } : {}), netMinor, amountMinor, grossMinor: netMinor + amountMinor,
    }));
    if (display.totalMinor !== order.totalMinor || display.taxMinor !== order.taxMinor
      || display.taxInclusive !== order.pricesIncludeTax) {
      throw new Error('finalize: display does not match the order');
    }
    if (taxByRate.reduce((sum, rate) => sum + rate.amountMinor, 0) !== order.taxMinor) {
      throw new Error('finalize: tax by rate does not sum to the order tax');
    }
  }
  // Frozen with the figures (#287), the default included, and never recomputed from the store's later capability:
  // absent on the snapshot is the default the figures used; `custom` computes as the default but records itself.
  const rounding = order.taxRounding ?? DEFAULT_TAX_ROUNDING;
  const taxRounding: TaxRounding = rounding.granularity === 'custom' ? { granularity: 'custom' }
    : rounding.granularity === 'woocommerce' ? { granularity: 'woocommerce', roundAtSubtotal: rounding.roundAtSubtotal }
    : { granularity: rounding.granularity, mode: rounding.mode };
  const used = options.taxLocation?.addressUsed;
  const taxAddress = used === 'billing' || used === 'shipping' ? used : undefined;
  const sale = saleAddresses(order);
  const addresses = { billing: orderAddress(sale.billing), shipping: orderAddress(sale.shipping) };
  if (taxAddress && !addresses[taxAddress]?.country) throw new Error(`finalize: the sale was taxed on the customer's ${taxAddress} address, which it does not have`);
  // #1064: the backstop for a list no setter checked; the stored list is always a clean copy.
  const taxIds = order.customer?.taxIds && cleanTaxIds(order.customer.taxIds);
  if (taxIds === null) throw new Error(TAX_IDS_INVALID);
  // Only a store that copies the customer's ids to a new order: any other gets the list as an unmarked sale sends it.
  // A removal keeps its mark without the capability too (it could not be read just now): the ids were removed at such a store.
  const mark = order.storeOrder ? undefined : order.customer?.taxIdSource;
  const taxIdSource = options.capabilities?.customerTaxIdsCopied === true || (mark === 'sale' && !taxIds?.length) ? mark : undefined;
  const now = (options.now ?? new Date()).toISOString();
  const noSessionTakenAt = payments.flatMap(({ noSessionRegisterId, takenAt }) => noSessionRegisterId !== undefined && takenAt !== undefined ? [takenAt] : []).sort().at(-1);
  const posOrder = freezeSentForm(markOtherSession({
    id, saleId: order.id, createdAt: afterClose?.createdAt ?? now, updatedAt: now, commandId: newId(), syncStatus: 'pending',
    currency: order.currency, pricesIncludeTax: order.pricesIncludeTax, lines, payments,
    ...(order.cashRoundings?.length ? { cashRoundings: order.cashRoundings.map((entry) => {
      const index = order.payments.findIndex((payment) => payment.id === entry.paymentId);
      if (index === -1) throw new Error('finalize: a cash rounding names no payment on the order');
      if (payments[index].paidBackMinor && payments[index].amountMinor === 0) throw new Error('finalize: a cash rounding names a leg paid back to 0');
      return { paymentId: payments[index].id, minor: entry.minor };
    }) } : {}),
    ...(order.taxExempt ? { taxExempt: true } : {}),
    ...(taxExemptReason !== undefined ? { taxExemptReason } : {}),
    ...(fees?.length ? { fees } : {}), ...(shipping?.length ? { shipping } : {}),
    subtotalMinor: order.subtotalMinor, discountMinor: order.discountMinor,
    taxMinor: order.taxMinor, totalMinor: order.totalMinor, taxRounding,
    ...(order.storeOrder ? { storeOrderId: order.storeOrder.id, baseRevision: order.storeOrder.revision, refundDueMinor: refundDue } : {}),
    ...(payBack ? { refundDueMinor } : {}),
    ...(order.coupons?.length ? { coupons: order.coupons.map((coupon) => ({
      code: coupon.code, couponId: coupon.couponId, discountMinor: coupon.discountMinor, discountTaxMinor: coupon.discountTaxMinor,
      ...(coupon.carried ? { carried: true as const } : {}),
      ...(coupon.lines !== undefined ? { lines: coupon.lines.map(({ lineId, discountMinor, discountTaxMinor, amountMinor }) => {
        const index = order.lineItems.findIndex((line) => line.id === lineId);
        if (index === -1) throw new Error("finalize: a coupon's line share names no line on the order");
        return { lineId: lines[index].id, discountMinor, discountTaxMinor, ...(amountMinor !== undefined ? { amountMinor } : {}) };
      }) } : {}),
    })) } : {}),
    ...(display && taxByRate ? { display, taxByRate } : {}),
    customer: order.customer || addresses.billing || addresses.shipping ? {
      ...(order.customer ? { id: order.customer.id, name: order.customer.name } : {}),
      ...(order.customer?.email !== undefined ? { email: order.customer.email } : {}),
      ...(addresses.billing ? { billing: addresses.billing } : {}),
      ...(addresses.shipping ? { shipping: addresses.shipping } : {}),
      ...(taxIds?.length ? { taxIds } : {}), ...(taxIdSource ? { taxIdSource } : {}) } : null,
    ...(order.note ? { note: order.note } : {}),
    ...(order.meta?.length ? { meta: order.meta.map((m) => ({ ...m })) } : {}),
    ...(taxAddress ? { taxAddress } : {}),
    ...(registerId !== undefined ? { registerId } : {}),
    ...(afterClose ? { countedInClosureOf: afterClose.sessionId } : {}),
    ...(options.cashierRef !== undefined ? { cashierRef: options.cashierRef } : {}),
    ...(options.cashierCheckId ? { cashierCheckId: options.cashierCheckId } : {}),
    ...(localWarnings?.length ? { localWarnings } : {}),
    ...(options.releasedPayments?.length ? { releasedPayments: [...options.releasedPayments] } : {}),
    ...(noSessionTakenAt !== undefined ? { noSessionTakenAt } : {}),
  }));
  if (posOrder.taxExempt && options.capabilities?.taxExemptReason === 'required' && !sendsTaxExemptReason(posOrder, options.capabilities.orderCreate)) {
    throw new Error('finalize: this sale cannot send the tax-exempt reason this store requires');
  }
  return posOrder;
}
