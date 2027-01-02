import { BehaviorSubject, type Observable } from 'rxjs';
import { resolvePrice, woocommerceTax, type woocommerceCoupons, type OrderCreateMeta, type OrderCreateTaxExemptReason, type ProductTraits, type ResolvedPrice, type TaxRounding } from '@tallyui/core';
import type { TaxContext, WooRate } from '../tax/types';
import { taxMicros, roundMicrosToMinor, roundedTaxByRate, MICROS_PER_MINOR } from '../tax/exact';
import { taxLogger } from '../tax/tax-provider';
import { capturedMinor, canMoveLeg, countsTowardPaid, isInMotion, legStatus, type PaymentLegStatus } from '../tender/payment-legs';
import { rederiveParts } from '../tender/cash-rounding';
import { allocateOrderDiscount } from './allocate-order-discount';
import { addQuantities, isReturnQuantity, isValidQuantity, lineGrossMinor } from './quantity';
import { exemptOrder } from './tax-exempt';
import { apportionLargestRemainders } from './apportion';
import { hasUnresolvedPartial } from './types';
import { woocommerceLine, woocommerceTotals, woocommerceCouponReplay } from './woocommerce-tax';
import type {
  Order,
  OrderCoupon,
  StoreOrderRef,
  LineItem,
  Discount,
  AppliedDiscount,
  Payment,
  CashRounding,
  CashRoundingPart,
  CustomerSummary,
  SaleAddresses, SaleAddressSource,
  AddLineInput,
  ChargeInput, ChargeLine, FeeLine, ShippingLine, LineTaxLine,
} from './types';

/** splitLine's refusal: a fixed line discount copied onto every split line would multiply it. */
export const SPLIT_FIXED_DISCOUNT = 'Remove the line’s fixed discount before splitting it';
/** splitLine's refusal: a part quantity cannot be split into whole units. */
export const SPLIT_PART_QUANTITY = 'This line has a part quantity, so it can’t be split by units.';
export const LOCKED_PAYMENT = 'A payment the store already holds cannot be removed';

/** Tax contexts already warned that per_rate_group_items fell back to per_order for inclusive lines (#287). */
const perRateGroupWarned = new WeakSet<TaxContext>();

let nextId = 0;
function uid(): string {
  return `${Date.now()}-${++nextId}`;
}

function roundHalfAway(n: number): number {
  return Math.sign(n) * Math.round(Math.abs(n));
}

/** A line's exact tax-exclusive amount for store-priced coupon apportionment (#790). */
function exTaxMicros(line: LineItem, woo: boolean): bigint {
  if (woo) return line.netMicros !== undefined ? BigInt(line.netMicros) : BigInt(line.netMinor) * MICROS_PER_MINOR;
  return BigInt(line.netMinor) * MICROS_PER_MINOR - (line.taxInclusive ? BigInt(line.taxMicros) : 0n);
}

/** The settlement totals of recalculated lines; the display figures derive from them (ADR-063). With `returns` (a returned line is in the sale) a total below 0 is kept, so it can be refused. */
function sumLines(lines: Pick<LineItem, 'netMinor' | 'taxMicros' | 'taxInclusive' | 'taxLines'>[], rounding?: TaxRounding, returns = false): { subtotalMinor: number; taxMinor: number; totalMinor: number } {
  const floor = (minor: number) => returns ? minor : Math.max(0, minor);
  // per_line_items, per_rate_group_items (#287): total = Σ rounded nets + tax (order-level-tax-calculation-strategy.js:44-49, order.entity.js:88-89).
  const rounded = roundedTaxByRate(lines, rounding);
  if (rounded) return { subtotalMinor: rounded.baseMinor, taxMinor: rounded.taxMinor, totalMinor: floor(rounded.baseMinor + rounded.taxMinor) };
  const mode = rounding?.granularity === 'per_order' ? rounding.mode : undefined;
  const netMinor = lines.reduce((sum, li) => sum + li.netMinor, 0);
  const lineTaxMicros = lines.reduce((sum, li) => sum + BigInt(li.taxMicros), 0n);
  const exclusiveTaxMicros = lines.reduce((sum, li) => li.taxInclusive ? sum : sum + BigInt(li.taxMicros), 0n);
  const taxMinor = roundMicrosToMinor(lineTaxMicros, mode);
  // Each line pays in its own mode: an inclusive line its gross, an exclusive line its net plus tax.
  // The totals sum the lines as recalculated; nothing is subtracted after tax.
  const linesTotal = netMinor + roundMicrosToMinor(exclusiveTaxMicros, mode);
  return { subtotalMinor: linesTotal - taxMinor, taxMinor, totalMinor: floor(linesTotal) };
}

/** A charge's amount in the order's tax mode, from its exact figures (vendurepos gap 2.10). */
export function chargeOrderModeMinor(charge: ChargeLine, pricesIncludeTax: boolean): number {
  if ((charge.amountIncludesTax ?? pricesIncludeTax) === pricesIncludeTax) return charge.amountMinor;
  if (charge.totalMinor !== undefined) return pricesIncludeTax ? charge.totalMinor : charge.netMinor; // WooCommerce
  const taxMinor = roundMicrosToMinor(BigInt(charge.taxMicros)); // generic: netMinor is the amount as entered
  return pricesIncludeTax ? charge.netMinor + taxMinor : charge.netMinor - taxMinor;
}

/** An own-mode amount on a line, in the display mode, converted on its own at the line's rates (ADR-063). */
function toDisplayMode(line: LineItem, amountMinor: number, displayInclusive: boolean): number {
  if (line.taxInclusive === displayInclusive) return amountMinor;
  const ratePpm = line.taxLines.reduce((sum, tax) => sum + tax.ratePpm, 0);
  const taxMinor = roundMicrosToMinor(taxMicros(amountMinor, ratePpm, line.taxInclusive));
  return line.taxInclusive ? amountMinor - taxMinor : amountMinor + taxMinor;
}

/**
 * A cart line after its own discounts, its share of the order discounts and its coupons, in the store's display mode:
 * WCPOS v2's cart Total (item.total). Computed from the settled line, never stored or sent (ADR-063 amendment, 2026-12-11).
 * WooCommerce: Woo's own line figure (gross when prices include tax, else net), so the display residue stays on Subtotal.
 * A return line follows the same rules; with no discount its Total is its display amount.
 */
export function displayLineTotalMinor(order: Order, lineId: string): number {
  const index = order.lineItems.findIndex((li) => li.id === lineId);
  if (index === -1) throw new Error(`No line ${lineId} in the order`);
  const li = order.lineItems[index];
  if (order.taxRounding?.granularity === 'woocommerce') return order.pricesIncludeTax ? li.totalMinor! : li.netMinor;
  return toDisplayMode(li, li.netMinor, order.pricesIncludeTax);
}

/** The original display amount for a discounted cart line, excluding differences due only to display rounding. */
export function displayLineOriginalMinor(order: Order, lineId: string): number | undefined {
  const index = order.lineItems.findIndex((li) => li.id === lineId);
  if (index === -1) throw new Error(`No line ${lineId} in the order`);
  const li = order.lineItems[index];
  if (li.unitPriceMinor < 0 || li.quantity < 0) return undefined;
  const sold = BigInt(lineGrossMinor(li.unitPriceMinor, li.quantity)) * MICROS_PER_MINOR;
  const settled = order.taxRounding?.granularity === 'woocommerce'
    ? BigInt(li.netMicros!) + (li.taxInclusive ? BigInt(li.taxMicros) : 0n)
    : BigInt(li.netMinor) * MICROS_PER_MINOR;
  // Half a minor unit exceeds six-decimal tax split noise and is at most the smallest visible discount.
  if (sold - settled < MICROS_PER_MINOR / 2n) return undefined;
  const original = order.display.lines[index].amountMinor;
  return original > displayLineTotalMinor(order, lineId) ? original : undefined;
}

/** A sale whose display figures do not add up (ADR-063). Its own class so `resume` refuses that draft and lets every other error through (#3202). */
export class DisplayFiguresError extends Error {}

/** Whether a coupon is on the order, carried ones and older coupon-made discounts included. */
export const holdsCoupon = (order: Pick<Order, 'coupons' | 'discounts'>) => !!order.coupons?.length || order.discounts.some((discount) => discount.couponCode !== undefined);

/**
 * The display residue's guard (ADR-063); throws when the arithmetic is wrong rather than rounded. With no converted
 * line it's exactly 0 (Σ gross = Σ net + Σ discounts). Otherwise each of the n non-zero rounded conversions is off by
 * at most half a cent, and the order-level tax rounding by at most one more, so |residue| ≤ ⌊n/2⌋ + 1.
 */
export function assertDisplayResidue(residue: number, convertedLines: number, conversions: number): void {
  const bound = convertedLines === 0 ? 0 : Math.floor(conversions / 2) + 1;
  if (Math.abs(residue) > bound) throw new DisplayFiguresError(`Display residue ${residue} exceeds its bound of ${bound} (ADR-063)`);
}

/** Whether two lines carry the same "Any" picks (#495): the same names in the same order with equal values; none matches none. */
export function samePicks(a: Pick<LineItem, 'anyAttributes' | 'attributes'>, b: Pick<LineItem, 'anyAttributes' | 'attributes'>): boolean {
  const names = a.anyAttributes ?? [], other = b.anyAttributes ?? [];
  return names.length === other.length && names.every((name, i) => name === other[i] && a.attributes?.[name] === b.attributes?.[name]);
}

/** The regular unit price to store with a catalogue line (ADR-077 d3): the base price when on sale, else the price charged. */
export function regularUnitPriceMinor(resolved: ResolvedPrice): number | undefined {
  return resolved.was === undefined ? resolved.current.amount : resolved.was.taxInclusive === resolved.current.taxInclusive ? resolved.was.amount : undefined;
}

/** Where a payment the till records now was taken: the session it knows, else the register's mark for none known. A payment with a session keeps it. */
export function takenWhere(payment: Pick<Payment, 'sessionId'>, sessionId?: string, registerId?: string): Pick<Payment, 'sessionId' | 'noSessionRegisterId'> {
  if (payment.sessionId !== undefined) return {};
  return sessionId !== undefined ? { sessionId } : registerId !== undefined ? { noSessionRegisterId: registerId } : {};
}

export interface OrderCouponContext {
  configs: ReadonlyMap<string, woocommerceCoupons.CouponDiscountConfig>;
  couponIds: ReadonlyMap<string, string>; // lower-case code to the connector's coupon id
  productCategories: ReadonlyMap<number, { id: number }[]>;
  calcDiscountsSequentially: boolean;
}

/** One code's amounts as the store priced them (TallyUI#709): per line, in that line's own tax mode. */
export interface StorePricedCoupon {
  couponId: string; // the store's id for the code, non-empty
  lines: ReadonlyArray<{ lineId: string; amountMinor: number }>; // safe integers >= 0, each lineId at most once
}

/** Coupons priced by the store (TallyUI#709): the till applies the amounts and never computes a coupon's value. */
export interface StorePricedCouponContext {
  kind: 'store-priced';
  carried?: true;
  priced: ReadonlyMap<string, StorePricedCoupon>; // lower-case code to its priced amounts
  /** couponPricingBasis(order) of the order the store priced. */
  basis: string;
}

/** A parked order's coupons, display coupon rows and post-coupon line figures, kept on a paid resume (ADR-077 d3, amended
 * 2026-11-19). They apply only while one of the parked live legs is live on the parked lines; else no figures, and the order is stale. */
export interface KeptCouponContext {
  kind: 'kept';
  coupons: readonly OrderCoupon[];
  displayRows: readonly number[];
  lines: ReadonlyMap<string, Pick<LineItem, 'netMinor' | 'netMicros' | 'totalMinor' | 'taxLines' | 'taxMicros'>>;
  basis: string; // couponPricingBasis of the order as restored
  linesBasis: string; // the same with no customer: a customer change goes stale but keeps the figures (#1059 R1)
  /** The ids of the live legs the figures were kept for: a leg added later never brings them back. */
  legIds: readonly string[];
}

/** An unlocked leg that is captured or in motion: the sale's total must not move (useSale's liveLeg). */
export function isLiveLeg(payment: Payment): boolean {
  return !payment.locked && (countsTowardPaid(payment) || isInMotion(payment));
}

/** What a store-priced coupon's amounts depend on (TallyUI#709). A price is good only while this is unchanged. */
export function couponPricingBasis(snapshot: Pick<Order, 'currency' | 'customer' | 'lineItems' | 'discounts' | 'exemptedFrom'>): string {
  // The exempt view has no rates; store pricing still depends on the taxed sale's inputs.
  const order = snapshot.exemptedFrom ?? snapshot;
  // Inputs only, never a computed figure, so applying or removing coupons can't change it; tax rates are inputs, so a re-tax moves it (#742).
  return JSON.stringify([order.currency, order.customer?.id ?? null,
    order.lineItems.map((li) => [li.id, li.productId, li.variantId ?? null, li.quantity, li.unitPriceMinor, li.taxInclusive,
      li.taxClass ?? null, li.taxStatus ?? null, li.discounts.map((d) => [d.type, d.value]), li.taxLines.map((t) => [t.code ?? null, t.ratePpm])]),
    order.discounts.map((d) => [d.type, d.value])]);
}

export interface OrderBuilderOptions {
  currency: string;
  taxContext: TaxContext;
  /** ADR-091: a part quantity on the 10^-6 grid may enter a line (the store's decimalQuantity capability). Off by default; nothing sets it until the keypad and wire PRs. */
  allowDecimalQuantity?: boolean;
  /** A line may have a whole quantity of -1 or less, a returned item that takes money off the sale (the store's `returnLines` capability). A function is asked at each change. Off by default: such a quantity is refused, or removes the line. */
  allowReturnLines?: boolean | (() => boolean);
  taxExempt?: true;
  id?: string;
  createdAt?: string; // a restored order's own (#742); absent is now
  storeOrder?: StoreOrderRef;
  afterClose?: Order['afterClose'];
  reopenedFor?: Order['reopenedFor'];
  couponContext?: OrderCouponContext;
  /** A restored paid draft's parked tax lines by line, fee or shipping id (row 497); held only while one of `legIds` is captured or moving. */
  heldRates?: { legIds: readonly string[]; taxLines: ReadonlyMap<string, readonly LineTaxLine[]> };
  /** A settle-only sale: its parked rates and coupon figures stay held once the payment they were kept for is voided. */
  holdFigures?: boolean;
}

type RoundingInput = { minor: number; kind?: CashRoundingPart['kind']; dependsOn?: readonly string[]; rule?: CashRoundingPart['rule'] };

export interface OrderBuilder {
  order$: Observable<Order>;
  addProduct(doc: any, traits: ProductTraits, options?: { variantId?: string; quantity?: number }): string;
  addLine(input: AddLineInput): string;
  addFee(input: ChargeInput): string;
  updateFee(id: string, patch: Partial<ChargeInput>): void;
  removeFee(id: string): void;
  addShipping(input: ChargeInput & { methodId?: string }): string;
  updateShipping(id: string, patch: Partial<ChargeInput & { methodId?: string }>): void;
  removeShipping(id: string): void;
  /** Sets a line's quantity; a finite 0 or less removes the line, but with `allowReturnLines` a whole -1 or less makes it a returned one. Throws a RangeError for a quantity outside the configured grid (ADR-091). */
  updateQuantity(lineId: string, quantity: number): void;
  /**
   * Splits a line of quantity N into N lines of quantity 1 (v2's cart Split): the line keeps its id at quantity 1 and
   * N − 1 copies with fresh ids, and fresh discount ids, follow it. Returns the new lines' ids; `[]`, emitting nothing,
   * for quantity 1 or an unknown line. Throws a RangeError (SPLIT_FIXED_DISCOUNT) for a line with a fixed discount.
   * A part quantity throws a RangeError (SPLIT_PART_QUANTITY).
   */
  splitLine(lineId: string): string[];
  /** Sets a line's unit price (a till price edit), in minor units of the order's currency and the line's own tax mode; its discounts and tax are recomputed.
   * `typed` says a cashier typed it: a line that is not custom is marked `typedPrice` when the amount differs from its present one. The mark is never removed here. */
  setUnitPrice(lineId: string, amountMinor: number, options?: { typed?: boolean }): void;
  /**
   * Edits a line's name, SKU or regular unit price (ADR-092 6b/6c); `regularUnitPriceMinor: null` removes it. Name and SKU
   * are trimmed and may not be empty. A catalogue line's first SKU edit keeps the SKU it was added with as `catalogueSku`.
   * A custom line refuses a regular price (ADR-077 d3). The whole patch is checked first, so a patch that throws changes nothing.
   * Only a custom line takes `taxStatus`, `taxClass` (`null`: the standard class), `virtual` and `downloadable`. A changed class
   * or status is taxed at today's rate, as if the line was added with it; an unchanged one keeps the line's rates.
   */
  updateLine(lineId: string, patch: { name?: string; sku?: string; regularUnitPriceMinor?: number | null;
    taxStatus?: 'taxable' | 'none'; taxClass?: string | null; virtual?: boolean; downloadable?: boolean }): void;
  /** Removes the unavailable mark from named lines without re-pricing. Skips missing ids and unmarked lines; emits once if anything changed, otherwise not at all. */
  clearUnavailable(lineIds: readonly string[]): void;
  removeItem(lineId: string): void;
  /**
   * Puts a removed line, fee or shipping line back as it was (#1095), at `index` clamped to its list's end, and
   * recalculates it as an add does; never re-priced. Throws a RangeError when its id, or a line discount's, is on the order.
   */
  restoreItem(kind: 'line' | 'fee' | 'shipping', item: LineItem | ChargeLine, index: number): void;
  applyLineDiscount(lineId: string, discount: Discount): void;
  applyOrderDiscount(discount: Discount): void;
  orderDiscountBase(): number;
  removeDiscount(discountId: string): void;
  /** ADR-094: `rounding` adds the leg's cash rounding entry with it, so no snapshot shows the leg without it (none when `minor` is 0). */
  addPayment(payment: Omit<Payment, 'id'> & { id?: string }, rounding?: RoundingInput): string;
  /** ADR-094: adds a cash rounding entry against an existing leg; it counts in totalMinor while that leg counts toward paid. */
  addCashRounding(entry: CashRounding & RoundingInput): void;
  getCashRoundingParts(): CashRoundingPart[];
  setCashRoundings(entries: readonly CashRounding[]): void;
  /**
   * Moves a leg's status; `takenAt` is set on the leg only on a move to captured, and `sessionId` with it (S3: the
   * session that captured the leg), only on a leg that has none yet. Without a `sessionId`, `registerId` marks such a
   * leg instead (`takenWhere`).
   */
  setPaymentStatus(paymentId: string, status: PaymentLegStatus, takenAt?: string, sessionId?: string, registerId?: string): boolean;
  /** Records an unlocked, captured payment as taken in place, once. */
  takePayment(paymentId: string, stamp: { takenAt: string; sessionId?: string; noSessionRegisterId?: string; amountMinor: number; tenderedMinor?: number; changeMinor?: number }): boolean;
  releasePayment(id: string, release: NonNullable<Payment['release']>): boolean;
  setServerPaymentAmount(paymentId: string, amountMinor: number): boolean;
  /** Records a server-capture leg's payment intent. False (nothing changes) for an unknown, locked or non-server leg, an intent that is not 1 to 255 characters, or a leg that already holds a different intent; true without a change when it holds the same one. */
  setPaymentIntent(paymentId: string, paymentIntentId: string): boolean;
  /** Bar a pending server leg (or a reopened captured one with an intent) from being recorded captured after an uncertain or confirmed cancel; permanent for a live leg, lifted only by liftPaymentCaptureBar (#1905). */
  barPaymentCapture(paymentId: string): boolean;
  /** Mark an unlocked pending server leg when the provider reports money the till did not record. */
  noteProviderTaken(paymentId: string): boolean;
  /** #1905: lift the bar from a reopened, captured server leg with an intent once its provider says the hold is already taken. False (nothing changes) for any other leg; a live leg's bar stays permanent. */
  liftPaymentCaptureBar(paymentId: string): boolean;
  setPaymentPartial(id: string, partial: NonNullable<Payment['partial']>): boolean;
  resolvePaymentPartial(id: string, resolution: 'voided' | 'refunded', resolvedBy: string, resolvedAt: string): boolean;
  removePayment(paymentId: string): void;
  setCustomer(customer: CustomerSummary | null): void;
  /** Sets the sale's own addresses with their source; `null` removes both keys (the sale then follows its customer). */
  setAddresses(addresses: SaleAddresses | null, source: SaleAddressSource): void;
  setTaxExempt(on: boolean): void;
  /** Staff-only reason on a tax-exempt sale; throws when the sale is not exempt. Never on exemptedFrom, a receipt or the display. */
  setTaxExemptReason(reason: OrderCreateTaxExemptReason | null): void;
  setNote(note: string): void;
  /** Replaces the order meta as given (`[]` removes it); `useSale().setMeta` checks keys before it calls this. */
  setMeta(meta: OrderCreateMeta[]): void;
  /** Replaces the coupon codes with their trimmed, lower-case, deduplicated list; a given context replaces the builder's coupon context. */
  setCoupons(codes: readonly string[], context?: OrderCouponContext | StorePricedCouponContext | KeptCouponContext): void;
  clear(): void;
  getSnapshot(): Order;
  snapshotWithout(paymentIds: readonly string[]): { order: Order; parts: CashRoundingPart[] };
}

export function createOrderBuilder(options: OrderBuilderOptions): OrderBuilder {
  const { taxContext, allowDecimalQuantity } = options;
  const quantityError = allowDecimalQuantity ? 'Quantity must be on the 10^-6 grid and > 0' : 'Quantity must be an integer >= 1';
  const returnsAllowed = () => typeof options.allowReturnLines === 'function' ? options.allowReturnLines() : options.allowReturnLines === true;
  /** Whether `quantity` makes a returned line; refuses one with a negative price. */
  function returnedLine(quantity: number, unitPriceMinor: number): boolean {
    if (!isReturnQuantity(quantity) || !returnsAllowed()) return false;
    if (unitPriceMinor < 0) throw new RangeError('Price must be >= 0');
    return true;
  }
  const unavailable = 'order builder: tax exemption is not available on a prices-include-tax store';
  let taxExempt = options.taxExempt === true;
  let taxExemptReason: OrderCreateTaxExemptReason | null = null;
  if (taxExempt && taxContext.pricesIncludeTax) throw new Error(unavailable);
  let storeOrder = options.storeOrder;
  let afterClose = options.afterClose;
  let reopenedFor = options.reopenedFor;
  let couponContext: OrderCouponContext | StorePricedCouponContext | KeptCouponContext | undefined = options.couponContext;
  const currency = options.currency.toUpperCase();
  const orderId = options.id ?? uid();
  const woo = taxContext.rounding?.granularity === 'woocommerce' && taxContext.getTaxRates ? taxContext.rounding : undefined;
  // Row 497: a held item's parked tax lines, while a held leg is captured or moving; a void ends the hold at the next build.
  const retaxedIds = new Set<string>(); // Lines and charges whose tax was edited no longer use their parked rates.
  // Each shipping charge's inherited class at its first recalculation: a restore adds shipping after every line, so with
  // unchanged tax settings a held charge's saved rate is that class's. It holds only while the lines still give that class.
  // Never overwritten: the class can come back.
  const firstInherited = new Map<string, string | null | undefined>();
  const heldFor = (id: string) => {
    const held = options.heldRates;
    return held?.taxLines.has(id) && !retaxedIds.has(id) && (options.holdFigures || payments.some((p) => held.legIds.includes(p.id) && (countsTowardPaid(p) || isInMotion(p))))
      ? held.taxLines.get(id) : undefined;
  };
  const toWooRates = (held: readonly LineTaxLine[]): WooRate[] => held.map((t, i) =>
    ({ id: t.rateId!, code: t.code ?? '', label: '', rate: (t.ratePpm / 10000).toFixed(4), priority: i, compound: t.compound ?? false, shipping: true }));
  const wooLine = (amount: number, taxClass: string | undefined, inclusive: boolean, untaxed = false, shipping = false, id?: string) => {
    const held = id !== undefined ? heldFor(id) : undefined;
    return woocommerceLine(amount, untaxed ? [] : held ? toWooRates(held) : taxContext.getTaxRates!(taxClass, { shipping }),
      inclusive, currency, woo!.roundAtSubtotal, taxContext.pricesIncludeTax);
  };
  const displayAmount = (line: LineItem, amount: number) => {
    if (!woo || line.taxInclusive === taxContext.pricesIncludeTax) return toDisplayMode(line, amount, taxContext.pricesIncludeTax);
    const item = wooLine(amount, line.taxClass, line.taxInclusive, line.taxStatus === 'none', false, line.id);
    return taxContext.pricesIncludeTax ? item.totalMinor : item.netMinor;
  };
  /** A recalculated line's remaining amount in the store's mode: the display's remaining and a percent fee's basis. */
  const storeModeMinor = (li: LineItem) =>
    woo ? taxContext.pricesIncludeTax ? li.totalMinor! : li.netMinor : toDisplayMode(li, li.netMinor, taxContext.pricesIncludeTax);

  let lineItems: LineItem[] = [];
  let fees: FeeLine[] = [];
  let shipping: ShippingLine[] = [];
  let orderDiscounts: AppliedDiscount[] = [];
  let payments: Payment[] = [];
  let parts: CashRoundingPart[] = [];
  function appendPart(paymentId: string, { minor, kind = 'unknown', dependsOn = [], rule }: RoundingInput) {
    parts.push({ paymentId, minor, kind, dependsOn: [...dependsOn], ...(rule ? { rule: { ...rule } } : {}) });
  }
  function getCashRoundingParts() {
    return parts.map(part => ({ ...part, dependsOn: [...part.dependsOn], ...(part.rule ? { rule: { ...part.rule } } : {}) }));
  }
  let customer: CustomerSummary | null = null;
  let saleAddressState: Pick<Order, 'addresses' | 'addressSource'> = {};
  let note = '';
  let meta: OrderCreateMeta[] = [];
  let couponCodes: string[] = [];
  let now = options.createdAt ?? new Date().toISOString();
  // As in v2 cart-restart.ts (monorepo#2183), the first entry starts an empty, unpaid sale.
  function restartIfEmpty(id: string | undefined) {
    if (id !== undefined || lineItems.length || fees.length || shipping.length || payments.length || parts.length) return;
    if (options.storeOrder !== undefined || options.afterClose !== undefined || options.reopenedFor !== undefined) return;
    now = new Date().toISOString();
  }
  const idFor = (given?: string) => { // an input's id (a restore's, #742), refused when already on the order; absent mints one
    if (given !== undefined && [...lineItems.flatMap((li) => [li, ...li.discounts]), ...fees, ...shipping, ...orderDiscounts, ...payments].some((x) => x.id === given))
      throw new RangeError(`Id ${given} is already on the order`);
    return given ?? uid();
  };

  const subject = new BehaviorSubject<Order>(buildOrder());

  /** Stored lines carry no order share; buildOrder recalculates each with its allocated share (ADR-062). */
  function recalculateLine(line: LineItem, orderDiscountMinor = 0, couponMinor = 0): LineItem {
    const grossMinor = lineGrossMinor(line.unitPriceMinor, line.quantity);

    // Each amount is what that discount actually removed, capped at what's left, matching buildOrder's order-discount path (ADR-062).
    // A returned line's discounts stay on it and count 0 until it is sold again.
    const returned = line.quantity < 0;
    const recalcedDiscounts = returned ? line.discounts.map((d) => ({ ...d, amountMinor: 0 })) : capSequentially(line.discounts, grossMinor);

    // The order share never exceeds what the line discounts leave (allocateOrderDiscount's bound).
    const lineDiscountMinor = returned ? 0 : Math.min(grossMinor, recalcedDiscounts.reduce((sum, d) => sum + d.amountMinor, 0));
    const discountMinor = lineDiscountMinor + orderDiscountMinor;
    // Store-priced coupons (#709) come off what the discounts leave, capped there; discountMinor never includes them (v6).
    const netMinor = grossMinor - discountMinor - Math.max(0, Math.min(couponMinor, grossMinor - discountMinor));
    if (woo) return { ...line, discounts: recalcedDiscounts, discountMinor, orderDiscountMinor,
      ...wooLine(netMinor, line.taxClass, line.taxInclusive, line.taxStatus === 'none', false, line.id) };
    const combinedRate = line.taxLines.reduce((sum, tax) => sum + tax.ratePpm, 0);
    // Tax in the line's own mode, from its own unit price × quantity: never re-tax a rounded base.
    const inclusiveTax = line.taxInclusive ? taxMicros(netMinor, combinedRate, true) : 0n;
    let allocatedTax = 0n;
    const taxLines = line.taxLines.map((tax, index) => {
      const micros = line.taxInclusive
        ? index === line.taxLines.length - 1
          ? inclusiveTax - allocatedTax
          : combinedRate === 0 ? 0n : inclusiveTax * BigInt(tax.ratePpm) / BigInt(combinedRate)
        : taxMicros(netMinor, tax.ratePpm, false);
      allocatedTax += micros;
      return { ...tax, taxMicros: micros.toString() };
    });

    return {
      ...line,
      discounts: recalcedDiscounts,
      discountMinor,
      orderDiscountMinor,
      netMinor,
      taxLines,
      taxMicros: allocatedTax.toString(),
    };
  }

  function computeDiscountAmount(discount: Discount, base: number): number {
    // Clamped here so both line and order discounts can never go negative (a negative
    // percentage or fixed value would otherwise raise the price instead of lowering it).
    if (discount.type === 'percentage') {
      return Math.max(0, roundHalfAway(base * discount.value / 100));
    }
    if (!Number.isInteger(discount.value)) throw new RangeError('Fixed discount must be integer minor units');
    return Math.max(0, Math.min(discount.value, base));
  }

  /** Applies each discount in turn: a percentage is computed on `base`, a fixed one on what is left,
   *  and each amount is capped at what the earlier ones leave (ADR-062). */
  function capSequentially<D extends Discount>(discounts: readonly D[], base: number): (D & { amountMinor: number })[] {
    let remaining = base;
    return discounts.map((d) => {
      const discount = d.type === 'fixed' && d.basisMinor !== undefined && base < d.basisMinor
        ? { ...d, value: roundHalfAway(d.value * base / d.basisMinor) } : d;
      const amountMinor = Math.min(remaining, computeDiscountAmount(discount, d.type === 'percentage' ? base : remaining));
      remaining -= amountMinor;
      return { ...d, amountMinor };
    });
  }

  function orderLineAmounts() {
    return lineItems.map((li) => woo ? lineGrossMinor(li.unitPriceMinor, li.quantity) - li.discountMinor : li.netMinor);
  }
  function orderDiscountBase(amounts = orderLineAmounts()) {
    return amounts.reduce((sum, amount) => sum + Math.max(0, amount), 0);
  }

  function buildOrder(): Order {
    // Row 497 for a line taxed from its class (#3669): its parked rates while they hold, then today's. A line already on
    // them is left as it is. Settle-only figures never leave theirs, and woo lines read their rates in wooLine.
    const parkedLines = options.holdFigures || woo ? undefined : options.heldRates?.taxLines;
    if (parkedLines) lineItems = lineItems.map((li) => {
      if (!li.taxFromClass || !parkedLines.has(li.id) || retaxedIds.has(li.id)) return li;
      const rates: readonly { code?: string; ratePpm: number }[] = heldFor(li.id) ?? classRates(li.taxClass, li.taxStatus === 'none');
      if (rates.length === li.taxLines.length && rates.every(({ code, ratePpm }, i) => code === li.taxLines[i].code && ratePpm === li.taxLines[i].ratePpm)) return li;
      return recalculateLine({ ...li, taxLines: rates.map(({ code, ratePpm }) => ({ ...(code !== undefined ? { code } : {}), ratePpm, taxMicros: '0' })) });
    });
    // Order discounts are pre-tax (ADR-062). The base is the lines' pre-order-discount amounts, each in its
    // own mode (an inclusive line's shelf amount, an exclusive line's net). A percentage discount is additive:
    // each is computed on that base, not on what an earlier order discount leaves (WCPOS `next` / WooCommerce
    // parity). A fixed discount is computed on what remains, as before. Every discount is then capped at what
    // remains, which decreases as each is applied, and the total is allocated to the lines, which are then
    // taxed on what is left.
    const lineAmounts = orderLineAmounts();
    const base = orderDiscountBase(lineAmounts);
    const recalcedOrderDiscounts = capSequentially(orderDiscounts, base);
    const shares = allocateOrderDiscount(lineAmounts, recalcedOrderDiscounts.reduce((sum, d) => sum + d.amountMinor, 0));
    const displaySourceLines = lineItems.map((li, index) => recalculateLine(li, shares[index]));
    const tagged = couponContext && 'kind' in couponContext ? couponContext : undefined;
    const store = tagged?.kind === 'store-priced' ? tagged : undefined, kept = tagged?.kind === 'kept' ? tagged : undefined;
    const replay = woo && couponCodes.length && !tagged ? woocommerceCouponReplay(displaySourceLines, couponCodes,
      couponContext as OrderCouponContext, (line) => { const held = heldFor(line.id); return held ? toWooRates(held) : taxContext.getTaxRates!(line.taxClass); },
      currency, woo.roundAtSubtotal, taxContext.pricesIncludeTax) : undefined;
    // Kept figures go only on the lines they were parked for, so a line edit never meets them (it goes stale instead).
    const keptOn = kept && couponCodes.length > 0 && (options.holdFigures || payments.some((p) => isLiveLeg(p) && kept.legIds.includes(p.id)))
      && couponPricingBasis({ currency, customer: null, lineItems, discounts: orderDiscounts }) === kept.linesBasis ? kept : undefined;
    let lines = replay?.lines ?? (keptOn ? displaySourceLines.map((li) => {
      const k = keptOn.lines.get(li.id);
      return k ? { ...li, netMinor: k.netMinor, taxLines: k.taxLines, taxMicros: k.taxMicros,
        ...(k.netMicros !== undefined ? { netMicros: k.netMicros } : {}), ...(k.totalMinor !== undefined ? { totalMinor: k.totalMinor } : {}) } : li;
    }) : displaySourceLines);
    if (fees.some((fee) => fee.percent !== undefined)) {
      // A percent fee (v2 Add Fee "%", order-math cart-line.ts calculatePercentAmount) is basis × percent / 100 of the
      // lines after coupons, in the store's mode. Unlike v2, which keeps and taxes the unrounded value, TallyUI rounds it
      // once, half up, to integer minor units, then builds it exactly as a fixed fee of that amount. Store-priced coupons
      // (#709): the lines as the loop below leaves them after its last code, since every settle there uses the fees.
      const taken = new Map<string, number>();
      if (store) for (const code of couponCodes)
        for (const { lineId, amountMinor } of store.priced.get(code)?.lines ?? []) taken.set(lineId, (taken.get(lineId) ?? 0) + amountMinor);
      const basisLines = taken.size ? lineItems.map((li, index) => taken.has(li.id) ? recalculateLine(li, shares[index], taken.get(li.id)) : displaySourceLines[index]) : lines;
      const net = basisLines.reduce((sum, li) => sum + storeModeMinor(li), 0);
      // More returned than sold: no fee, since a charge below 0 is refused.
      const basis = BigInt(lineItems.some((li) => li.quantity < 0) ? Math.max(0, net) : net);
      // Exact: the percent in ten-thousandths (validated to 4 places), so 100% is 1_000_000n.
      fees = fees.map((fee) => fee.percent === undefined ? fee : recalculateCharge(fee.id, { ...fee,
        amountMinor: Number((basis * BigInt(Math.round(fee.percent * 10000)) + 500000n) / 1000000n) }));
    }

    // Row 497: held charges recalculate on every build, so a hold starts once payments restore and ends at a void.
    if (options.heldRates) fees = fees.map((fee) => fee.percent !== undefined ? fee : { ...fee, ...recalculateCharge(fee.id, fee) });
    if (woo || options.heldRates) shipping =shipping.map((charge) => ({ ...charge, ...recalculateCharge(charge.id, charge, true) }));
    const charges = [...fees, ...shipping];
    const returns = lineItems.some((li) => li.quantity < 0);
    const taxedCharges = charges.map((charge) => ({ ...charge, taxInclusive: charge.amountIncludesTax ?? taxContext.pricesIncludeTax,
      taxMicros: charge.taxLines.reduce((sum, tax) => sum + BigInt(tax.taxMicros), 0n).toString() }));
    const settle = (items: LineItem[]) => woo ? woocommerceTotals(items, fees, shipping, currency, woo.roundAtSubtotal, taxContext.pricesIncludeTax)
      : { ...sumLines([...items, ...taxedCharges], taxContext.rounding, returns), subtotalMinor: sumLines(items, taxContext.rounding).subtotalMinor };
    let totals = settle(lines);
    let coupons = replay?.coupons ?? keptOn?.coupons.map((coupon) => ({ ...coupon }));
    const displayBasis = (t: typeof totals) => taxContext.pricesIncludeTax ? t.totalMinor : t.totalMinor - t.taxMinor;
    const storeDisplayRows: number[] = [];
    if (store && couponCodes.length) {
      // #709: each code's amounts come off its lines in code order; its figures are what it took off the settlement
      // totals, so they telescope: Σ discountMinor = S₀ − S and Σ discountTaxMinor = T₀ − T exactly.
      const taken = new Map<string, number>();
      coupons = couponCodes.map((code) => {
        const priced = store.priced.get(code);
        for (const { lineId, amountMinor } of priced?.lines ?? []) taken.set(lineId, (taken.get(lineId) ?? 0) + amountMinor);
        const beforeLines = lines;
        lines = lineItems.map((li, index) => taken.has(li.id) ? recalculateLine(li, shares[index], taken.get(li.id)) : displaySourceLines[index]);
        const before = totals;
        totals = settle(lines);
        storeDisplayRows.push(displayBasis(before) - displayBasis(totals));
        // A settlement subtotal is a difference of separately rounded sums (lines total less order-rounded tax), so a
        // rounding cent could in principle move it against a coupon; a coupon never shows as raising the price.
        const coupon = { code, couponId: priced?.couponId ?? '', discountMinor: Math.max(0, before.subtotalMinor - totals.subtotalMinor),
          discountTaxMinor: Math.max(0, before.taxMinor - totals.taxMinor), ...(store.carried ? { carried: true as const } : {}) };
        const fallbackId = priced?.lines.find(({ lineId }) => lineItems.some((li) => li.id === lineId))?.lineId;
        const fallbackIndex = lineItems.findIndex((li) => li.id === fallbackId);
        if (fallbackIndex === -1) {
          // No priced line remains: a non-zero coupon has no split, so step 3 sends the order below version 9.
          return coupon.discountMinor === 0 && coupon.discountTaxMinor === 0 ? { ...coupon, lines: [] } : coupon;
        }
        const e = lines.map((line, i) => exTaxMicros(beforeLines[i], !!woo) - exTaxMicros(line, !!woo));
        const t = lines.map((line, i) => BigInt(beforeLines[i].taxMicros) - BigInt(line.taxMicros));
        const discountShares = apportionLargestRemainders(e, coupon.discountMinor, fallbackIndex);
        const taxShares = apportionLargestRemainders(t, coupon.discountTaxMinor, fallbackIndex);
        return { ...coupon, lines: lineItems.map((li, i) => ({ lineId: li.id, discountMinor: discountShares[i], discountTaxMinor: taxShares[i],
          ...(store.carried ? { amountMinor: priced?.lines.find(({ lineId }) => lineId === li.id)?.amountMinor ?? 0 } : {}) }))
          .filter((line) => line.discountMinor !== 0 || line.discountTaxMinor !== 0 || (line.amountMinor ?? 0) !== 0) };
      });
    }
    const { subtotalMinor, taxMinor, totalMinor } = totals;
    const taxedLines = [...lines, ...taxedCharges];
    if (taxContext.rounding?.granularity === 'per_rate_group_items' && taxedLines.some((li) => li.taxInclusive) && !perRateGroupWarned.has(taxContext)) {
      perRateGroupWarned.add(taxContext);
      taxLogger.warn('per_rate_group_items with inclusive lines: using per_order figures until the display has a rounding row (#287, #310)');
    }
    const discountMinor = lines.reduce((sum, li) => sum + li.discountMinor, 0);
    // Display figures (ADR-063): every discount the cashier entered, and each line's order share, converted on its own
    // into the display mode. A line in the display mode shows quantity × unit price; a converted line shows its
    // converted remaining (netMinor) plus its rows and share, so it's never less than them. The subtotal is derived
    // from the settlement total, so every sum is exact; the rounding residue goes to the converted lines' amounts,
    // never to a discount or an unconverted line.
    const taxInclusive = taxContext.pricesIncludeTax;
    const figures = displaySourceLines.map((li) => {
      // A negative-priced (return) line shows what settlement charges for it (recalculateLine caps it at 0 today),
      // with no rows: its capped "discounts" are the negative gross cancelled, not money off. A returned item's count 0.
      const returned = li.unitPriceMinor < 0 || li.quantity < 0;
      const discounts = returned ? [] : li.discounts.map((d) => ({
        discountId: d.id, ...(d.label !== undefined ? { label: d.label } : {}), amountMinor: displayAmount(li, d.amountMinor),
      }));
      const shareMinor = displayAmount(li, li.orderDiscountMinor);
      const remainingMinor = storeModeMinor(li);
      const amountMinor = !woo && li.taxInclusive === taxInclusive && !returned ? lineGrossMinor(li.unitPriceMinor, li.quantity)
        : discounts.reduce((sum, d) => sum + d.amountMinor, remainingMinor + shareMinor);
      return { line: { lineId: li.id, amountMinor, discounts }, shareMinor, remainingMinor, returned };
    });
    const displayLines = figures.map((f) => f.line);
    const orderDiscountDisplay = figures.reduce((sum, f) => sum + f.shareMinor, 0);
    // A store-priced row (#709) is the drop it caused in the figure the display subtotal is derived from: the
    // order-rounded tax over lines and charges can put discountMinor + discountTaxMinor a cent off it, and the display must add up.
    const displayCoupons = coupons?.map(({ code, discountMinor, discountTaxMinor }, k) =>
      ({ code, amountMinor: store ? storeDisplayRows[k] : keptOn ? keptOn.displayRows[k] : discountMinor + (taxInclusive ? discountTaxMinor : 0) }));
    const displayDiscount = displayLines.reduce(
      (sum, line) => line.discounts.reduce((lineSum, d) => lineSum + d.amountMinor, sum), orderDiscountDisplay)
      + (displayCoupons?.reduce((sum, row) => sum + row.amountMinor, 0) ?? 0);
    const chargeRows = (items: ChargeLine[]) => items.map((charge) => ({ id: charge.id, name: charge.name,
      amountMinor: woo ? taxInclusive ? charge.totalMinor! : charge.netMinor : chargeOrderModeMinor(charge, taxInclusive) }));
    const displayFees = chargeRows(fees), displayShipping = chargeRows(shipping);
    let displaySubtotal = (taxInclusive ? totalMinor : totalMinor - taxMinor) + displayDiscount
      - [...displayFees, ...displayShipping].reduce((sum, charge) => sum + charge.amountMinor, 0);
    const ownRows = taxExempt ? new Map([...displayLines.map(({ lineId, amountMinor }) => [lineId, amountMinor] as const),
      ...[...displayFees, ...displayShipping].map(({ id, amountMinor }, index) => [id, charges[index].exemptMinor ?? amountMinor] as const)]) : undefined;
    let residue = displaySubtotal - displayLines.reduce((sum, line) => sum + line.amountMinor, 0);
    if (woo) {
      // ADR-076: the last shipping row, else fee, else product takes either sign of residue.
      const charge = displayShipping.at(-1) ?? displayFees.at(-1);
      const last = charge ?? displayLines.at(-1);
      if (last) last.amountMinor += residue;
      if (charge) displaySubtotal -= residue;
      residue = displaySubtotal - displayLines.reduce((sum, line) => sum + line.amountMinor, 0);
    }
    const converted = displaySourceLines.flatMap((li, index) => li.taxInclusive === taxInclusive ? [] : [index]);
    const conversions = converted.reduce((count, index) => count + [displaySourceLines[index].netMinor, displaySourceLines[index].orderDiscountMinor,
      ...displaySourceLines[index].discounts.map((d) => d.amountMinor)].filter((x) => x !== 0).length, 0);
    if (woo) assertDisplayResidue(residue, converted.length, conversions);
    else {
      // The generic display charge row must equal what is stored and sent (core fiscal-figures.ts), so only a taxed converted charge takes residue, a cent each, the one whose own rounding moved against the residue first.
      const rows = [...fees.map((charge, i) => [charge, displayFees[i]] as const), ...shipping.map((charge, i) => [charge, displayShipping[i]] as const)]
        .flatMap(([charge, row]) => (charge.amountIncludesTax ?? taxInclusive) !== taxInclusive && row.amountMinor !== 0
          && BigInt(charge.taxMicros) !== 0n ? [[charge, row] as const] : []);
      assertDisplayResidue(residue, converted.length + rows.length, conversions + rows.length);
      const t = Math.sign(residue);
      // error × t: the row's rounding error against the residue, before it takes any (exact = the charge in the order's mode).
      const takers = rows.map(([charge, row], k) => ({ row, k, e: (BigInt(row.amountMinor) * MICROS_PER_MINOR - BigInt(charge.netMinor) * MICROS_PER_MINOR
        - (taxInclusive ? 1n : -1n) * BigInt(charge.taxMicros)) * BigInt(t) }));
      if (residue !== 0) takers.sort((a, b) => a.e < b.e ? -1 : a.e > b.e ? 1 : b.k - a.k);
      // Only a row whose rounding moved against the residue (e × t < 0) takes; the rest is left to the converted lines.
      for (const { row, e } of takers) {
        if (residue === 0 || e >= 0n) break;
        row.amountMinor += t;
        displaySubtotal -= t;
        residue -= t;
      }
    }
    // Largest converted remaining first (ties to the earlier line). A negative residue takes a line down to its rows
    // and share at most, then moves on: six 2-cent inclusive lines can owe −3 with no line above 2. The spill is a
    // crash guard; it never fired in a 200k-cart fuzz. Negative-priced (return) lines convert as they are and never
    // take residue; refunds get their own design.
    let left = residue;
    const takers = converted.filter((index) => !figures[index].returned);
    for (const index of takers.sort((a, b) => figures[b].remainingMinor - figures[a].remainingMinor || a - b)) {
      if (left === 0) break;
      const take = left > 0 ? left : Math.max(left, -figures[index].remainingMinor);
      displayLines[index].amountMinor += take;
      left -= take;
    }
    if (left !== 0) throw new DisplayFiguresError(`Display residue ${left} left over with no converted line to take it (ADR-063)`);
    // Checked here, not only in tests: every figure >= 0, and no line shows less than its own rows and share (lines
    // with a non-negative gross; a return line's negative amount is its own).
    if (displayDiscount < 0) throw new DisplayFiguresError(`Display discount ${displayDiscount} is negative (ADR-063)`);
    const negativeCoupon = displayCoupons?.find((row) => row.amountMinor < 0);
    if (negativeCoupon) throw new DisplayFiguresError(`Display coupon ${negativeCoupon.code} is negative (ADR-063)`);
    for (const { line, shareMinor, returned } of figures) {
      if (returned && line.discounts.length > 0) throw new DisplayFiguresError(`Return line ${line.lineId} shows discount rows (ADR-063)`);
      if (returned || woo) continue;
      const rows = line.discounts.reduce((sum, d) => sum + d.amountMinor, 0);
      if (shareMinor < 0 || line.discounts.some((d) => d.amountMinor < 0) || line.amountMinor < rows + shareMinor) {
        throw new DisplayFiguresError(`Display line ${line.lineId} shows ${line.amountMinor}, less than its rows ${rows} and share ${shareMinor} (ADR-063)`);
      }
    }
    // ADR-094: an entry counts while its leg counts toward paid; the subtotal above stays unrounded.
    const sums = new Map<string, number>();
    for (const part of parts) sums.set(part.paymentId, (sums.get(part.paymentId) ?? 0) + part.minor);
    const live = Array.from(sums, ([paymentId, minor]) => ({ paymentId, minor }))
      .filter(entry => entry.minor !== 0 && payments.some(p => p.id === entry.paymentId && countsTowardPaid(p)));
    const total = totalMinor + live.reduce((sum, e) => sum + e.minor, 0);
    const display = {
      taxInclusive, subtotalMinor: displaySubtotal, discountMinor: displayDiscount, taxMinor, totalMinor: total,
      lines: displayLines, orderDiscountMinor: orderDiscountDisplay,
      ...(displayCoupons ? { coupons: displayCoupons } : {}),
      ...(fees.length ? { fees: displayFees } : {}),
      ...(shipping.length ? { shipping: displayShipping } : {}),
    };
    const paidMinor = capturedMinor(payments);
    const balanceDueMinor = Math.max(0, total - paidMinor);
    const changeDueMinor = Math.max(0, paidMinor - total);

    const order: Order = {
      id: orderId,
      ...(storeOrder !== undefined ? { storeOrder } : {}),
      ...(afterClose !== undefined ? { afterClose } : {}),
      ...(reopenedFor !== undefined ? { reopenedFor } : {}),
      status: 'draft',
      lineItems: lines,
      ...(coupons ? { coupons } : {}),
      ...(fees.length ? { fees: [...fees] } : {}),
      ...(shipping.length ? { shipping: [...shipping] } : {}),
      discounts: recalcedOrderDiscounts,
      payments: [...payments],
      ...(live.length ? { cashRoundings: live.map((e) => ({ ...e })) } : {}),
      customer,
      ...saleAddressState,
      note,
      ...(meta.length ? { meta: meta.map((m) => ({ ...m })) } : {}),
      subtotalMinor,
      discountMinor,
      taxMinor,
      totalMinor: total,
      display,
      paidMinor,
      balanceDueMinor,
      changeDueMinor,
      currency,
      pricesIncludeTax: taxContext.pricesIncludeTax,
      ...(taxContext.rounding ? { taxRounding: taxContext.rounding } : {}),
      createdAt: now,
      updatedAt: new Date().toISOString(),
    };
    // #709: the store's amounts still apply while stale, so the cart shows the last known prices; finalize refuses it.
    if (store && couponCodes.length && couponPricingBasis(order) !== store.basis) order.couponPricesStale = true;
    if (kept && couponCodes.length && (!keptOn || couponPricingBasis(order) !== kept.basis)) order.couponPricesStale = true;
    if (!ownRows) return order;
    const exempt = exemptOrder(order, ownRows);
    if (taxExemptReason) exempt.taxExemptReason = { ...taxExemptReason };
    return exempt;
  }

  function changePaymentStatus(payment: Payment, status: PaymentLegStatus, takenAt?: string, sessionId?: string, registerId?: string, release?: Payment['release']) {
    const paymentId = payment.id;
    const stamp = status === 'captured' && takenAt !== undefined
      ? { takenAt, ...takenWhere(payment, sessionId, registerId) } : {};
    const { providerTaken: _taken, ...ended } = payment;
    payments = payments.map((p) => p.id === paymentId ? { ...ended, status, ...stamp, ...(release && { release }) } : p);
    if (countsTowardPaid(payment) && !countsTowardPaid({ status })) {
      const order = buildOrder();
      const goodsMinor = order.totalMinor - (order.cashRoundings ?? []).reduce((sum, entry) => sum + entry.minor, 0);
      parts = rederiveParts({ goodsMinor, payments, parts, stoppedLegId: paymentId });
    }
    emit();
    return true;
  }

  function emit() {
    subject.next(buildOrder());
  }

  function recalculateEditedCharge(before: ChargeLine, input: ChargeInput, shipping = false): ChargeLine {
    const statusChanged = (before.taxStatus ?? 'taxable') !== (input.taxStatus ?? 'taxable');
    const classChanged = woo
      ? !shipping && woocommerceTax.normalizeTaxClass(before.taxClass) !== woocommerceTax.normalizeTaxClass(input.taxClass)
      : (before.taxClass ?? '') !== (input.taxClass ?? '');
    const { id } = before;
    if ((!statusChanged && !classChanged) || retaxedIds.has(id)) return recalculateCharge(id, input, shipping);
    retaxedIds.add(id);
    try {
      return recalculateCharge(id, input, shipping);
    } catch (error) {
      retaxedIds.delete(id);
      throw error;
    }
  }

  function recalculateCharge(id: string, input: ChargeInput, shipping = false): ChargeLine {
    if (!Number.isInteger(input.amountMinor)) throw new RangeError('Amount must be integer minor units');
    if (input.amountMinor < 0) throw new RangeError('Amount must be >= 0');
    if (input.exemptMinor !== undefined && !Number.isInteger(input.exemptMinor)) throw new RangeError('Exempt amount must be integer minor units');
    if (input.exemptMinor !== undefined && input.exemptMinor < 0) throw new RangeError('Exempt amount must be >= 0');
    if (!input.name.trim()) throw new RangeError('Name must not be empty');
    if (input.amountIncludesTax !== undefined && typeof input.amountIncludesTax !== 'boolean') throw new RangeError('amountIncludesTax must be a boolean');
    if (shipping && input.percent !== undefined) throw new RangeError('Shipping cannot be a percentage');
    if (input.percent !== undefined && !(Number.isFinite(input.percent) && input.percent > 0 && input.percent <= 100
      && Math.round(input.percent * 10000) / 10000 === input.percent)) throw new RangeError('Percent must be > 0 and <= 100, with at most 4 decimal places');
    const taxStatus = input.taxStatus ?? 'taxable';
    const inclusive = input.amountIncludesTax ?? taxContext.pricesIncludeTax;
    const mode = { ...(input.amountIncludesTax !== undefined ? { amountIncludesTax: input.amountIncludesTax } : {}),
      ...(input.exemptMinor !== undefined ? { exemptMinor: input.exemptMinor } : {}),
      ...(input.percent !== undefined ? { percent: input.percent } : {}) };
    if (woo) {
      const inherits = shipping && (taxContext.shippingTaxClass === undefined || taxContext.shippingTaxClass === 'inherit');
      const taxClass = shipping
        ? inherits
          ? woocommerceTax.resolveInheritedShippingTaxClass(lineItems.map((line) => ({
            tax_class: line.taxClass, taxable: line.taxStatus !== 'none',
          })), taxContext.taxClassSlugs ?? [])
          : taxContext.shippingTaxClass
        : input.taxClass;
      if (inherits && !firstInherited.has(id)) firstInherited.set(id, taxClass);
      const classMoved = inherits && firstInherited.get(id) !== taxClass;
      // A `none` shipping line is untaxed as WCPOS saves it (its _woocommerce_pos_data meta clears the store's shipping taxes).
      const untaxed = shipping ? taxStatus === 'none' || taxClass === woocommerceTax.NO_SHIPPING_TAX : taxStatus === 'none';
      const line = wooLine(input.amountMinor, taxClass === woocommerceTax.NO_SHIPPING_TAX || (shipping && untaxed) ? undefined : taxClass,
        inclusive, untaxed, shipping, classMoved ? undefined : id);
      return { id, name: input.name, amountMinor: input.amountMinor, taxClass: input.taxClass, taxStatus, ...mode,
        ...(input.storeLineId !== undefined ? { storeLineId: input.storeLineId } : {}),
        ...line };
    }
    const code = taxContext.getTaxRateCode?.(input.taxClass), held = heldFor(id);
    const line = recalculateLine({
      id, productId: id, name: input.name, sku: '', unitPriceMinor: input.amountMinor, quantity: 1,
      taxLines: held ? held.map(({ code, ratePpm }) => ({ ...(code !== undefined ? { code } : {}), ratePpm, taxMicros: '0' })) : [{ ...(code !== undefined ? { code } : {}),
        ratePpm: taxStatus === 'none' ? 0 : taxContext.getTaxRatePpm(input.taxClass), taxMicros: '0' }],
      discounts: [], discountMinor: 0, orderDiscountMinor: 0, netMinor: 0, taxMicros: '0',
      taxInclusive: inclusive,
    });
    return { id, name: input.name, amountMinor: input.amountMinor, taxClass: input.taxClass, taxStatus, ...mode,
      ...(input.storeLineId !== undefined ? { storeLineId: input.storeLineId } : {}),
      taxLines: line.taxLines, netMinor: line.netMinor, taxMicros: line.taxMicros };
  }

  /** Outside woo, a tax class's rate today; it carries the backend's name for it when one is mapped (#287, #288). */
  function classRates(taxClass: string | undefined, untaxed: boolean) {
    const code = taxContext.getTaxRateCode?.(taxClass);
    return [{ ...(code !== undefined ? { code } : {}), ratePpm: untaxed ? 0 : taxContext.getTaxRatePpm(taxClass) }];
  }

  function addLine(input: AddLineInput): string {
    const { productId, variantId, unitPrice } = input;
    const quantity = input.quantity ?? 1;
    if (unitPrice.currency !== currency) throw new RangeError('Line currency must match ' + currency);
    if (!Number.isInteger(unitPrice.amount)) throw new RangeError('Price must be integer minor units');
    const returned = returnedLine(quantity, unitPrice.amount);
    if (!returned && !isValidQuantity(quantity, allowDecimalQuantity)) throw new RangeError(quantityError);
    if (input.regularUnitPriceMinor !== undefined && (!Number.isInteger(input.regularUnitPriceMinor) || input.regularUnitPriceMinor < 0))
      throw new RangeError('Regular price must be integer minor units >= 0');
    if (!input.custom && (input.virtual || input.downloadable)) throw new RangeError('Only a custom line has virtual or downloadable');
    const parked = input.id !== undefined && (options.holdFigures || !input.taxRates) ? heldFor(input.id) : undefined;
    const taxRates = woo ? wooLine(lineGrossMinor(unitPrice.amount, quantity), input.taxClass, unitPrice.taxInclusive ?? taxContext.pricesIncludeTax, input.taxStatus === 'none', false, input.id).taxLines
      : parked ? parked.map(({ code, ratePpm }) => ({ ...(code !== undefined ? { code } : {}), ratePpm }))
      : !input.taxRates ? classRates(input.taxClass, input.taxStatus === 'none')
      : input.taxStatus === 'none' ? [{ ratePpm: 0 }] : input.taxRates;
    const taxInclusive = unitPrice.taxInclusive ?? taxContext.pricesIncludeTax;
    const fromClass = !woo && input.taxRates === undefined;

    const existing = lineItems.find(
      (li) => !returned && li.quantity > 0 && input.storeLineId === undefined && !input.separate && !input.custom && !li.custom && li.productId === productId && li.variantId === variantId && li.taxInclusive === taxInclusive
        && (!woo || li.taxClass === input.taxClass && (li.taxStatus === 'none') === (input.taxStatus === 'none'))
        && (li.taxFromClass === true) === fromClass
        && li.regularUnitPriceMinor === input.regularUnitPriceMinor && samePicks(li, input)
        // An edited name or SKU never merges (ADR-092 6b), so a later scan adds a new line.
        && li.name === input.name && li.sku === (input.sku ?? '')
        && li.unitPriceMinor === unitPrice.amount && li.taxLines.length === taxRates.length
        && li.taxLines.every((tax, index) => tax.code === taxRates[index].code && tax.ratePpm === taxRates[index].ratePpm),
    );

    if (existing) {
      lineItems = lineItems.map((li) =>
        li.id === existing.id ? recalculateLine({ ...li, quantity: addQuantities(li.quantity, quantity) }) : li,
      );
      emit();
      return existing.id;
    }

    const lineId = idFor(input.id);
    const line: LineItem = {
      id: lineId,
      ...(input.storeLineId !== undefined ? { storeLineId: input.storeLineId } : {}),
      ...((input.custom ? input.taxClass !== undefined : woo) ? { taxClass: input.taxClass } : {}),
      // Outside woo, a line taxed from its class keeps the class and a marker, so a re-tax or resume re-derives its rates.
      ...(fromClass ? { ...(input.taxClass !== undefined ? { taxClass: input.taxClass } : {}), taxFromClass: true as const } : {}),
      productId,
      ...(input.custom ? { custom: true as const } : {}),
      ...(input.custom && input.virtual === true ? { virtual: true as const } : {}),
      ...(input.custom && input.downloadable === true ? { downloadable: true as const } : {}),
      ...(input.taxStatus === 'none' ? { taxStatus: 'none' as const } : {}),
      variantId,
      ...(input.stockPoolId !== undefined && !input.custom ? { stockPoolId: input.stockPoolId } : {}),
      ...(input.unavailable !== undefined && !input.custom ? { unavailable: input.unavailable } : {}),
      name: input.name,
      ...(input.attributes && Object.keys(input.attributes).length ? { attributes: { ...input.attributes } } : {}),
      ...(input.anyAttributes?.length ? { anyAttributes: [...input.anyAttributes] } : {}),
      sku: input.sku ?? '',
      imageUrl: input.imageUrl,
      unitPriceMinor: unitPrice.amount,
      ...(input.typedPrice === true && !input.custom ? { typedPrice: true as const } : {}),
      ...(input.regularUnitPriceMinor !== undefined && !input.custom ? { regularUnitPriceMinor: input.regularUnitPriceMinor } : {}),
      quantity,
      taxLines: taxRates.map((tax) => ({ ...tax, taxMicros: '0' })),
      discounts: [],
      discountMinor: 0,
      orderDiscountMinor: 0,
      netMinor: 0,
      taxMicros: '0',
      taxInclusive,
      // TV4b derives the store-level flag with Medusa's own precedence (region
      // preference, then currency), so a disagreement should be rare. It can
      // still happen, for example when a price preference changes after the
      // settings were read. Keeping the line in its own mode means the customer
      // pays exactly the shelf price, as Medusa's checkout would.
      ...(taxInclusive !== taxContext.pricesIncludeTax
        ? { priceTaxModeConverted: taxInclusive ? 'inclusive-to-exclusive' as const : 'exclusive-to-inclusive' as const }
        : {}),
    };

    const calculated = recalculateLine(line);
    restartIfEmpty(input.id);
    lineItems = [...lineItems, calculated];
    emit();
    return lineId;
  }

  return {
    order$: subject.asObservable(),
    addLine,

    addFee(input) {
      const fee = recalculateCharge(idFor(input.id), input);
      restartIfEmpty(input.id);
      fees = [...fees, fee]; emit(); return fee.id;
    },
    updateFee(id, patch) {
      const fee = fees.find((entry) => entry.id === id);
      if (!fee) throw new Error(`Unknown fee ${id}`);
      const { storeLineId: _storeLineId, exemptMinor: _exemptMinor, ...changes } = patch;
      const input = { ...fee, ...changes };
      if ('amountMinor' in changes || 'amountIncludesTax' in changes || 'percent' in changes) delete input.exemptMinor;
      const updated = recalculateEditedCharge(fee, input);
      fees = fees.map((entry) => entry.id === id ? updated : entry); emit();
    },
    removeFee(id) {
      if (!fees.some((entry) => entry.id === id)) throw new Error(`Unknown fee ${id}`);
      fees = fees.filter((entry) => entry.id !== id); emit();
    },
    addShipping(input) {
      const charge = { ...recalculateCharge(idFor(input.id), input, true), methodId: input.methodId };
      restartIfEmpty(input.id);
      shipping = [...shipping, charge]; emit(); return charge.id;
    },
    updateShipping(id, patch) {
      const charge = shipping.find((entry) => entry.id === id);
      if (!charge) throw new Error(`Unknown shipping ${id}`);
      const { storeLineId: _storeLineId, exemptMinor: _exemptMinor, ...changes } = patch;
      const input = { ...charge, ...changes };
      if ('amountMinor' in changes || 'amountIncludesTax' in changes || 'percent' in changes) delete input.exemptMinor;
      const updated = { ...recalculateEditedCharge(charge, input, true), methodId: input.methodId };
      shipping = shipping.map((entry) => entry.id === id ? updated : entry); emit();
    },
    removeShipping(id) {
      if (!shipping.some((entry) => entry.id === id)) throw new Error(`Unknown shipping ${id}`);
      shipping = shipping.filter((entry) => entry.id !== id); emit();
    },

    addProduct(doc, traits, opts) {
      const productId = traits.getId(doc);
      if (!traits.isSellable(doc)) throw new Error("addProduct: this product isn't sold in this store's channel");
      const variant = opts?.variantId !== undefined && traits.getVariants
        ? traits.getVariants(doc, { currency }).find((variant) => variant.id === opts.variantId) : undefined;
      if (opts?.variantId !== undefined && traits.getVariants && !variant)
        throw new Error(`Unknown variant ${opts.variantId} for product ${productId}`);
      const resolved = resolvePrice(variant ? variant.prices : traits.getPrices(doc, { currency }), currency);
      if (!resolved) throw new Error('No price in ' + currency + ' for product ' + productId);
      const unitPrice = resolved.current, regularPrice = regularUnitPriceMinor(resolved);
      return addLine({
        productId,
        variantId: opts?.variantId,
        name: traits.getName(doc),
        sku: variant?.sku ?? traits.getSku(doc),
        imageUrl: traits.getImageUrl(doc),
        unitPrice,
        ...(regularPrice !== undefined ? { regularUnitPriceMinor: regularPrice } : {}),
        quantity: opts?.quantity,
        taxClass: traits.getTaxClass?.(doc, opts?.variantId),
        ...(traits.getTaxStatus?.(doc, opts?.variantId) === 'none' ? { taxStatus: 'none' as const } : {}),
      });
    },

    updateQuantity(lineId, quantity) {
      if (!Number.isFinite(quantity)) throw new RangeError(quantityError);
      const returned = returnedLine(quantity, lineItems.find((li) => li.id === lineId)?.unitPriceMinor ?? 0);
      if (quantity === 0 || (quantity < 0 && !returnsAllowed())) {
        // Treat zero, and a negative without returned lines, as removal
        lineItems = lineItems.filter((li) => li.id !== lineId);
      } else {
        if (!returned && !isValidQuantity(quantity, allowDecimalQuantity)) throw new RangeError(quantityError);
        lineItems = lineItems.map((li) =>
          li.id === lineId ? recalculateLine({ ...li, quantity }) : li,
        );
      }
      emit();
    },

    splitLine(lineId) {
      const index = lineItems.findIndex((li) => li.id === lineId);
      const source = lineItems[index];
      if (!source) return [];
      if (!Number.isInteger(source.quantity)) throw new RangeError(SPLIT_PART_QUANTITY);
      if (source.quantity <= 1) return [];
      if (source.discounts.some((d) => d.type === 'fixed')) throw new RangeError(SPLIT_FIXED_DISCOUNT);
      // Not through addLine, whose merge would fold the copies back into one line.
      const { storeLineId: _storeLineId, ...copy } = source;
      const copies = Array.from({ length: source.quantity - 1 }, () =>
        recalculateLine({ ...copy, id: uid(), quantity: 1, discounts: source.discounts.map((d) => ({ ...d, id: uid() })) }));
      lineItems = [...lineItems.slice(0, index), recalculateLine({ ...source, quantity: 1 }), ...copies, ...lineItems.slice(index + 1)];
      emit();
      return copies.map((li) => li.id);
    },

    setUnitPrice(lineId, amountMinor, options) {
      if (!Number.isInteger(amountMinor)) throw new RangeError('Price must be integer minor units');
      if (amountMinor < 0) throw new RangeError('Price must be >= 0');
      if (!lineItems.some((li) => li.id === lineId)) throw new Error(`Unknown line ${lineId}`);
      lineItems = lineItems.map((li) =>
        li.id === lineId ? recalculateLine({ ...li, unitPriceMinor: amountMinor,
          ...(options?.typed && !li.custom && amountMinor !== li.unitPriceMinor ? { typedPrice: true as const } : {}) }) : li,
      );
      emit();
    },

    updateLine(lineId, patch) {
      const name = patch.name?.trim();
      if (name === '') throw new RangeError('A line needs a name');
      const sku = patch.sku?.trim();
      if (sku === '') throw new RangeError('A line needs a SKU');
      const regular = patch.regularUnitPriceMinor;
      if (regular != null && (!Number.isInteger(regular) || regular < 0)) throw new RangeError('Regular price must be integer minor units >= 0');
      const li = lineItems.find((line) => line.id === lineId);
      if (!li) throw new Error(`Unknown line ${lineId}`);
      // ADR-077 d3: a custom line has no regular price; addLine drops one too.
      if (li.custom && regular != null) throw new RangeError('A custom line has no regular price');
      if (!li.custom && [patch.taxStatus, patch.taxClass, patch.virtual, patch.downloadable].some((value) => value !== undefined))
        throw new RangeError('Only a custom line has its tax, virtual or downloadable edited');
      const next: LineItem = { ...li, ...(name !== undefined ? { name } : {}),
        ...(sku !== undefined ? { sku, ...(!li.custom && li.catalogueSku === undefined ? { catalogueSku: li.sku } : {}) } : {}),
        ...(regular != null ? { regularUnitPriceMinor: regular } : {}) };
      if (regular === null) delete next.regularUnitPriceMinor;
      const taxClass = patch.taxClass === undefined ? li.taxClass : patch.taxClass ?? undefined;
      const untaxed = (patch.taxStatus ?? li.taxStatus) === 'none';
      if (taxClass !== li.taxClass || untaxed !== (li.taxStatus === 'none')) {
        retaxedIds.add(lineId);
        if (taxClass === undefined) delete next.taxClass; else next.taxClass = taxClass;
        if (untaxed) next.taxStatus = 'none'; else delete next.taxStatus;
        if (!woo) Object.assign(next, { taxLines: classRates(taxClass, untaxed).map((rate) => ({ ...rate, taxMicros: '0' })), taxFromClass: true });
      }
      for (const fact of ['virtual', 'downloadable'] as const)
        if (patch[fact]) next[fact] = true; else if (patch[fact] === false) delete next[fact];
      lineItems = lineItems.map((line) => line.id === lineId ? recalculateLine(next) : line);
      emit();
    },

    clearUnavailable(lineIds) {
      let changed = false;
      lineItems = lineItems.map((line) => {
        if (line.unavailable !== true || !lineIds.includes(line.id)) return line;
        const { unavailable: _unavailable, ...sold } = line;
        changed = true;
        return sold;
      });
      if (changed) emit();
    },

    removeItem(lineId) {
      lineItems = lineItems.filter((li) => li.id !== lineId);
      emit();
    },

    restoreItem(kind, item, index) {
      for (const { id } of kind === 'line' ? [item, ...(item as LineItem).discounts] : [item]) idFor(id);
      const at = <T>(list: T[], entry: T) => { const i = Math.min(index, list.length); return [...list.slice(0, i), entry, ...list.slice(i)]; };
      if (kind === 'line') lineItems = at(lineItems, recalculateLine(item as LineItem));
      else {
        const charge = item as ShippingLine, recalculated = { ...charge, ...recalculateCharge(charge.id, charge, kind === 'shipping') };
        if (kind === 'fee') fees = at(fees, recalculated); else shipping = at(shipping, recalculated);
      }
      emit();
    },

    applyLineDiscount(lineId, discount) {
      lineItems = lineItems.map((li) => {
        if (li.id !== lineId) return li;
        const base = lineGrossMinor(li.unitPriceMinor, li.quantity);
        const applied: AppliedDiscount = {
          ...discount,
          id: idFor(discount.id),
          amountMinor: computeDiscountAmount(discount, base),
        };
        return recalculateLine({ ...li, discounts: [...li.discounts, applied] });
      });
      emit();
    },

    orderDiscountBase,
    applyOrderDiscount(discount) {
      const applied: AppliedDiscount = {
        ...discount,
        id: idFor(discount.id),
        amountMinor: computeDiscountAmount(discount, 0),
      };
      orderDiscounts = [...orderDiscounts, applied];
      emit();
    },

    removeDiscount(discountId) {
      orderDiscounts = orderDiscounts.filter((d) => d.id !== discountId);
      lineItems = lineItems.map((li) => {
        const filtered = li.discounts.filter((d) => d.id !== discountId);
        if (filtered.length !== li.discounts.length) {
          return recalculateLine({ ...li, discounts: filtered });
        }
        return li;
      });
      emit();
    },

    addPayment(payment, rounding) {
      const id = idFor(payment.id);
      payments = [...payments, { ...payment, id }];
      if (rounding && rounding.minor !== 0) appendPart(id, rounding);
      emit();
      return id;
    },

    addCashRounding(entry) {
      appendPart(entry.paymentId, entry);
      emit();
    },

    setCashRoundings(entries) {
      parts = [];
      for (const entry of entries) if (entry.minor !== 0) appendPart(entry.paymentId, { minor: entry.minor });
      emit();
    },

    getCashRoundingParts,

    setPaymentPartial(id, partial) {
      const payment = payments.find((p) => p.id === id);
      if (!payment || payment.status !== 'pending' || payment.locked) return false;
      payments = payments.map((p) => p.id === id ? { ...p, partial } : p);
      emit();
      return true;
    },

    resolvePaymentPartial(id, resolution, resolvedBy, resolvedAt) {
      const payment = payments.find((p) => p.id === id);
      if (!payment || payment.status !== 'pending' || payment.locked || !hasUnresolvedPartial(payment)) return false;
      const partial = { ...payment.partial!, resolution, resolvedBy, resolvedAt };
      const { providerTaken: _taken, ...ended } = payment;
      payments = payments.map((p) => p.id === id ? { ...ended, partial, status: resolution === 'voided' ? 'voided' : 'failed' } : p);
      emit();
      return true;
    },

    setPaymentStatus(paymentId, status, takenAt, sessionId, registerId) {
      const payment = payments.find((p) => p.id === paymentId);
      if (!payment || payment.locked || !canMoveLeg(legStatus(payment), status)) return false;
      return changePaymentStatus(payment, status, takenAt, sessionId, registerId);
    },

    takePayment(paymentId, stamp) {
      const payment = payments.find((p) => p.id === paymentId);
      if (!payment || payment.locked || !countsTowardPaid(payment) || payment.takenAt !== undefined) return false;
      payments = payments.map((p) => p === payment ? { ...p, ...stamp } : p);
      emit();
      return true;
    },

    releasePayment(id, release) {
      const payment = payments.find((p) => p.id === id);
      if (!payment || payment.locked || !isInMotion(payment) || hasUnresolvedPartial(payment)) return false;
      return changePaymentStatus(payment, 'voided', undefined, undefined, undefined, release);
    },

    setServerPaymentAmount(paymentId, amountMinor) {
      const leg = payments.find(payment => payment.id === paymentId);
      if (!leg || leg.captureMode !== 'server' || leg.locked || (legStatus(leg) !== 'pending' && legStatus(leg) !== 'captured')
        || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) return false;
      payments = payments.map(payment => payment.id === paymentId ? { ...payment, amountMinor } : payment);
      emit();
      return true;
    },

    setPaymentIntent(paymentId, paymentIntentId) {
      const payment = payments.find((leg) => leg.id === paymentId);
      if (!payment || payment.locked || payment.captureMode !== 'server'
        || typeof paymentIntentId !== 'string' || paymentIntentId.length < 1 || paymentIntentId.length > 255 || paymentIntentId.includes('\u0000')) return false;
      if (payment.paymentIntentId !== undefined) return payment.paymentIntentId === paymentIntentId;
      payments = payments.map((leg) => leg.id === paymentId ? { ...leg, paymentIntentId } : leg);
      emit();
      return true;
    },

    noteProviderTaken(paymentId) {
      const payment = payments.find((leg) => leg.id === paymentId);
      if (!payment || payment.locked || payment.captureMode !== 'server' || payment.status !== 'pending') return false;
      if (payment.providerTaken) return true;
      payments = payments.map((leg) => leg.id === paymentId ? { ...leg, providerTaken: true } : leg);
      emit();
      return true;
    },

    barPaymentCapture(paymentId) {
      const payment = payments.find((leg) => leg.id === paymentId);
      if (!payment || payment.locked || payment.captureMode !== 'server' || (legStatus(payment) !== 'pending'
        && !(payment.reopened && payment.paymentIntentId && legStatus(payment) !== 'voided'))) return false;
      if (payment.captureBarred) return true;
      payments = payments.map((leg) => leg.id === paymentId ? { ...leg, captureBarred: true } : leg);
      emit();
      return true;
    },

    liftPaymentCaptureBar(paymentId) {
      const payment = payments.find((leg) => leg.id === paymentId);
      if (!payment || payment.locked || payment.captureMode !== 'server' || !payment.reopened
        || !payment.paymentIntentId || legStatus(payment) !== 'captured') return false;
      if (!payment.captureBarred) return true;
      const { captureBarred: _bar, ...unbarred } = payment;
      payments = payments.map((leg) => leg.id === paymentId ? unbarred : leg);
      emit();
      return true;
    },

    removePayment(paymentId) {
      if (payments.some((p) => p.id === paymentId && p.locked)) throw new RangeError(LOCKED_PAYMENT);
      payments = payments.filter((p) => p.id !== paymentId);
      emit();
    },

    setCustomer(c) {
      customer = c;
      emit();
    },

    setAddresses(addresses, addressSource) {
      saleAddressState = addresses ? { addresses, addressSource } : {};
      emit();
    },

    setTaxExempt(on) {
      if (on && taxContext.pricesIncludeTax) throw new Error(unavailable);
      taxExempt = on;
      if (!on) taxExemptReason = null;
      emit();
    },

    setTaxExemptReason(reason) {
      if (reason && !taxExempt) throw new Error('A tax-exempt reason needs a tax-exempt sale');
      taxExemptReason = reason ? { ...reason } : null;
      emit();
    },

    setNote(n) {
      note = n;
      emit();
    },

    setMeta(next) {
      meta = next.map((m) => ({ ...m }));
      emit();
    },

    setCoupons(codes, context) {
      const nextContext = context ?? couponContext;
      const normalized = [...new Set(codes.map((code) => code.trim().toLowerCase()))];
      if (normalized.length && !nextContext) throw new Error('Coupon context is required');
      if (nextContext && 'kind' in nextContext && nextContext.kind === 'kept') {
        if (normalized.join('\n') !== nextContext.coupons.map((coupon) => coupon.code).join('\n')) throw new RangeError('Kept coupons keep their parked codes');
        const ids = [...nextContext.lines.keys(), ...nextContext.coupons.flatMap((coupon) => coupon.lines?.map((line) => line.lineId) ?? [])];
        if (ids.some((id) => !lineItems.some((li) => li.id === id))) throw new RangeError('Kept coupons name a line not on the sale');
      } else for (const code of normalized) {
        if (nextContext && 'kind' in nextContext) {
          const priced = nextContext.priced.get(code);
          if (!priced) throw new RangeError(`Unknown coupon ${code}`);
          if (!priced.couponId) throw new RangeError(`Coupon ${code} has no id`);
          const ids = priced.lines.map((line) => line.lineId);
          if (new Set(ids).size !== ids.length || priced.lines.some((line) => !Number.isSafeInteger(line.amountMinor) || line.amountMinor < 0))
            throw new RangeError(`Coupon ${code} has an invalid amount`);
          if (ids.some((id) => !lineItems.some((li) => li.id === id && li.unitPriceMinor >= 0)))
            throw new RangeError(`Coupon ${code} prices a line not on the sale`);
          continue;
        }
        const config = nextContext!.configs.get(code);
        if (!config) throw new RangeError(`Unknown coupon ${code}`);
        // The engine needs the regular price as WCPOS pos_data to find sale lines, which would also reset manual price cuts; lifting this waits (ADR-077 d3).
        if (config.exclude_sale_items) throw new RangeError(`Coupon ${code} excludes sale items`);
        const couponId = nextContext!.couponIds.get(code);
        if (couponId === undefined || couponId === '') throw new RangeError(`Coupon ${code} has no id`);
      }
      if (context) couponContext = context;
      couponCodes = normalized;
      emit();
    },

    clear() {
      taxExempt = false;
      taxExemptReason = null;
      storeOrder = undefined;
      afterClose = undefined;
      reopenedFor = undefined;
      lineItems = [];
      fees = [];
      shipping = [];
      orderDiscounts = [];
      payments = [];
      parts = [];
      customer = null;
      saleAddressState = {};
      note = '';
      meta = [];
      couponCodes = [];
      if (couponContext && 'kind' in couponContext) couponContext = undefined;
      emit();
    },

    getSnapshot() {
      return subject.getValue();
    },

    snapshotWithout(paymentIds) {
      // buildOrder also recalculates lines, fees and shipping when a payment stops holding figures.
      const livePayments = payments, liveParts = parts, liveLines = lineItems, liveFees = fees, liveShipping = shipping;
      try {
        payments = payments.filter(payment => !paymentIds.includes(payment.id));
        parts = parts.filter(part => !paymentIds.includes(part.paymentId));
        return { order: buildOrder(), parts: getCashRoundingParts() };
      } finally {
        payments = livePayments;
        parts = liveParts;
        lineItems = liveLines;
        fees = liveFees;
        shipping = liveShipping;
      }
    },
  };
}
