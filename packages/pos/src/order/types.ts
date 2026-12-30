import type { CustomerAddress, CustomerTaxId, Money, OrderCreateMeta, OrderCreateTaxExemptReason, TaxRounding } from '@tallyui/core';
import type { PaymentLegStatus } from '../tender/payment-legs';

/** A store-priced coupon's share of one line (#790, docs/contract/order-create-v9.md), tax-exclusive, in integer minor units. */
export interface OrderCouponLine {
  lineId: string;
  discountMinor: number;    // >= 0
  discountTaxMinor: number; // >= 0
  /** The store's priced amount in this line's own tax mode; present only on a carried coupon. */
  amountMinor?: number;
}

export interface OrderCoupon {
  code: string; // lower-case code
  couponId: string; // the connector's coupon id, as a string
  discountMinor: number; // the coupon's discount (WooCommerce's replay, or the store's own prices, #709), ex tax, in integer minor units
  discountTaxMinor: number; // its tax, in integer minor units
  /** The store refused this code at send and the sale was charged at its price; it is never sent as a coupon. */
  carried?: true;
  /** #790: present only on a store-priced coupon. It holds the coupon's share of each line, in lineItems order, with no zero entries unless a carried coupon's amountMinor is non-zero. */
  lines?: OrderCouponLine[];
}

/** The store order a reopened cart edits (ADR-090): its id, the revision it was read at, and the till's id for it when a till made it. */
export interface StoreOrderRef { id: string; revision: string; uuid?: string }

export interface Order {
  id: string;
  /** Set only on a reopened sale; absent on every new sale. */
  storeOrder?: StoreOrderRef;
  /** Set only on a reopened sale whose closed session's closure already counted it (ADR-077, Front desk 2026-11-21): it is re-sent with its original time and register, in no session, with the payment legs, fees, shipping and tax that closure counted, at the legs' sum as its total. */
  afterClose?: { sessionId: string; createdAt: string; registerId?: string; payments: Array<{ id: string; method: string; amountMinor: number }>;
    taxMinor: number; fees: Array<Pick<ChargeLine, 'totalMinor' | 'taxLines'>>; shipping: Array<Pick<ChargeLine, 'totalMinor' | 'taxLines'>> };
  /** Set by reopenRefusedOrder on the draft of a till sale refused with `unknown_variant` (uvp, desk ruling 5 Dec 2026): line removal and the leg-by-leg pay-back apply only to it. Draft-only; finalize never stores it. */
  reopenedFor?: 'unknown_variant';
  status: 'draft' | 'parked' | 'saved' | 'completed';
  lineItems: LineItem[];
  fees?: FeeLine[];
  shipping?: ShippingLine[];
  discounts: AppliedDiscount[];
  /** Present only when coupons are set, by WooCommerce's replay or at the store's prices (#709); discountMinor excludes coupons, which are carried here. */
  coupons?: OrderCoupon[];
  /** TallyUI#709: present (true) only when store-priced coupons are set and couponPricingBasis(order) no longer equals their basis. */
  couponPricesStale?: true;
  payments: Payment[];
  /** ADR-094: a cash leg that settles the sale at a rounded due records the signed difference here, counted in totalMinor; only entries whose leg counts toward paid are built in. Absent when empty. */
  cashRoundings?: CashRounding[];
  /** Present only on a tax-exempt sale, with every tax figure zero; finalize requires the store's `taxExempt` capability. */
  taxExempt?: true;
  /** Set by reopenRefusedOrder on the draft of a refused exempt sale reopened where exemption is not available; resume shows TAX_EXEMPT_REMOVED once and never carries it on. */
  taxExemptDropped?: true;
  /** Present only on a tax-exempt sale whose store declares `taxExemptReason`: staff-only, sent at order.create 13, never on a receipt, the customer display or the note. */
  taxExemptReason?: OrderCreateTaxExemptReason;
  /** The same sale without exemption, used only to restore and turn exemption off; never stored by finalize. */
  exemptedFrom?: Order;
  customer: CustomerSummary | null;
  /** Absent: the customer's own addresses, source `customer` (every pre-5.2 draft). Present, `{}` included: these, whatever the customer holds. */
  addresses?: SaleAddresses;
  /** Present exactly when `addresses` is. */
  addressSource?: SaleAddressSource;
  note: string;
  /** The sale's order meta, WooCommerce's custom fields (ADR-092 6d). Set with `useSale().setMeta`, parked with the draft,
   *  stored on the order, and sent at order.create 12. Keys are unique; none starts with `_`. Absent when there is none. */
  meta?: OrderCreateMeta[];
  currency: string;
  pricesIncludeTax: boolean;
  /** The store's tax rounding strategy the figures were computed with (#287), from the sale's tax context; absent is per_order. */
  taxRounding?: TaxRounding;
  // Settlement figures, sent in `order.create` (ADR-038, ADR-062). Show `display` instead (ADR-063).
  subtotalMinor: number;      // settlement: excl. tax, after line and order discounts (both pre-tax, ADR-062)
  discountMinor: number;      // settlement: Σ lineItems[].discountMinor, each in its line's own mode, so it mixes modes; not for display
  taxMinor: number;           // settlement: rounded once per order, unless taxRounding says otherwise (#287)
  totalMinor: number;         // settlement: what the customer pays
  display: DisplayTotals;
  paidMinor: number;          // captured legs only
  balanceDueMinor: number;    // max(0, total − paid), counting captured legs only
  changeDueMinor: number;     // max(0, paid − total), counting captured legs only
  createdAt: string;
  updatedAt: string;
}

/** An Order as it was stored and sent, whose customer id may have been left out. */
export type SentOrder = Omit<Order, 'customer'> & { customer: (Omit<CustomerSummary, 'id'> & { id?: string }) | null };

/**
 * Figures for showing the cart or a receipt in the store's display mode (ADR-063); never sent to the server.
 * A parked order's saved draft may carry them; they are recomputed from the lines on resume, so never authoritative.
 */
export interface DisplayTotals {
  taxInclusive: boolean;      // = order.pricesIncludeTax
  subtotalMinor: number;      // product lines before discounts, excluding fees and shipping (ADR-075)
  discountMinor: number;      // Σ lines' discount rows + orderDiscountMinor + coupon rows, in the display mode; >= 0
  taxMinor: number;           // = order.taxMinor (added when exclusive, included when inclusive)
  totalMinor: number;         // = order.totalMinor
  lines: DisplayLine[];       // in lineItems order; Σ amountMinor = subtotalMinor
  fees?: Array<{ id: string; name: string; amountMinor: number }>;
  shipping?: Array<{ id: string; name: string; amountMinor: number }>;
  /** Present exactly when Order.coupons is. */
  coupons?: Array<{ code: string; amountMinor: number }>;
  orderDiscountMinor: number; // the order discounts as one row, not allocated: Σ each line's share, converted on its own
}

/** One line in the display mode (ADR-063): before any discount, with its own discounts as sub-rows. */
export interface DisplayLine {
  lineId: string;
  amountMinor: number;        // quantity × unit price, or WooCommerce's line figure; a residue recipient may adjust it
  discounts: { discountId: string; label?: string; amountMinor: number }[]; // this line's own discounts, each converted on its own
}

export interface LineItem {
  id: string;
  /** The store's id for a line the reopened sale keeps; absent on a line the till added. */
  storeLineId?: string;
  /** The line's tax class: kept under woo granularity, on a custom line that has one, and on a class-taxed line outside woo. */
  taxClass?: string;
  /** Set outside woo granularity when the line's rates came from the tax context for taxClass (absent: rates the caller gave, or a draft from before this field); a re-tax or resume re-derives them. */
  taxFromClass?: true;
  /** WooCommerce's stored net at rounding precision, in integer micro-minor units, and its rounded gross. */
  netMicros?: string;
  totalMinor?: number;
  custom?: true;
  /** Custom lines only (ADR-099): the store product is virtual; sent at order.create 14. */
  virtual?: true;
  /** Custom lines only (ADR-099): the store product is downloadable; sent at order.create 14. */
  downloadable?: true;
  taxStatus?: 'none';
  productId: string;
  variantId?: string;
  /** The stock pool (StockLevel.poolId) the line's variant was added with; read by the till's stock guard when the host's stockFor has no record of the variant. Never finalized or sent. */
  stockPoolId?: string;
  /** Reopened unknown_variant only: the catalogue reports this line's variant gone (reopenRefusedOrder's variantGone);
   * complete() refuses with REOPEN_LINE_UNAVAILABLE while such a line remains. Never finalized or sent. */
  unavailable?: true;
  name: string;
  /** The variant's chosen options, name to value (#495). */
  attributes?: Record<string, string>;
  /** The names in attributes the cashier picked for the variant's "Any" option groups (#495); absent when none. */
  anyAttributes?: string[];
  sku: string;
  /** The SKU the line was added with, set the first time the cashier edits a catalogue line's SKU (ADR-092 6b); absent means `sku` is the catalogue's. */
  catalogueSku?: string;
  imageUrl?: string;
  unitPriceMinor: number;     // as sold, integer
  /** The unit price was typed on the till, so resume leaves it (ADR-110). Absent on a line nobody typed a price on, on a custom line, and in a sale stored before this field. */
  typedPrice?: true;
  /** The catalogue's regular unit price, in the line's own tax mode like unitPriceMinor; absent on custom lines (ADR-077 d3). */
  regularUnitPriceMinor?: number;
  quantity: number;           // integer >= 1
  taxLines: LineTaxLine[];    // stacked rates on the same net base (ADR-040)
  discounts: AppliedDiscount[];
  discountMinor: number;      // line discounts + orderDiscountMinor, in the line's own mode
  orderDiscountMinor: number; // this line's allocated share of the order discounts (ADR-062)
  netMinor: number;           // unitPriceMinor × quantity − discountMinor − any coupons; under WooCommerce, the rounded exclusive net
  taxMicros: string;          // Σ taxLines[].taxMicros, decimal string of a bigint
  taxInclusive: boolean;      // the price's own tax mode; the order's when the price has none
  /** Set only when the price's tax mode differs from the order's; named price mode → order mode. */
  priceTaxModeConverted?: 'inclusive-to-exclusive' | 'exclusive-to-inclusive';
}

export interface ChargeLine {
  id: string;
  /** The store's id for a line the reopened sale keeps; absent on a line the till added. */
  storeLineId?: string;
  netMicros?: string;
  totalMinor?: number;
  name: string;
  amountMinor: number; // integer >= 0, as entered, in the charge's own mode (amountIncludesTax, else the order's; ADR-075)
  /** A reopened exempt sale's stored net for this charge: while the sale is exempt, the charge's own row is this amount whatever today's rate; switching exemption off prices the charge from its entered amount (the original gross). The quoted price stands. */
  exemptMinor?: number;
  taxClass?: string;
  taxStatus: 'taxable' | 'none';
  /** The cashier's mode for this charge (v2 "Amount includes tax"); absent means the order's. Never stored on a finalized order; a `chargeTaxMode` store keeps it in the stored charge's `entered`. */
  amountIncludesTax?: boolean;
  /** A fee's percentage of the cart (v2 Add Fee "%"): the builder sets `amountMinor` to it on every build. Fees only. Never stored on a finalized order. */
  percent?: number;
  taxLines: LineItem['taxLines'];
  netMinor: number;
  taxMicros: string;
}
export interface FeeLine extends ChargeLine {}
export interface ShippingLine extends ChargeLine { methodId?: string }
export interface ChargeInput { id?: string; name: string; amountMinor: number; taxClass?: string; taxStatus?: 'taxable' | 'none'; storeLineId?: string; amountIncludesTax?: boolean; percent?: number;
  /** A reopened exempt sale's stored net for this charge: while the sale is exempt, the charge's own row is this amount whatever today's rate; switching exemption off prices the charge from its entered amount (the original gross). The quoted price stands. */
  exemptMinor?: number;
}

export interface LineTaxLine {
  code?: string;
  rateId?: number;
  compound?: boolean;
  ratePpm: number;
  taxMicros: string;          // exact, decimal string of a bigint
}

export interface Discount {
  id?: string; // as an input, a restored discount's own (#742); a taken id throws
  type: 'percentage' | 'fixed';
  value: number;              // percentage: percent (e.g. 10); fixed: integer minor units
  /** A fixed order discount made at reopen (uvp, desk ruling Q10 5 Dec 2026): the order-discount base it was taken on; on a smaller base it scales pro rata. Draft-only; never sent. */
  basisMinor?: number;
  label?: string;
  couponCode?: string;
}

export interface AppliedDiscount extends Discount {
  id: string;
  amountMinor: number;        // an order discount: its own-mode amount, allocated across the lines
}

/** ADR-094: one cash rounding, the signed minor units its leg (`paymentId`) settled the sale above (+) or below (-) its due. */
export interface CashRounding { paymentId: string; minor: number }

/** ADR-094 item 8: one rounding event on a leg; sale state only (open sale and parked draft), never on order.create. */
export interface CashRoundingPart {
  paymentId: string;
  kind: 'settle' | 'pick' | 'writeOff' | 'unknown';
  minor: number;
  /** Legs that counted toward paid when the part was made (settle, writeOff); [] for pick and unknown. */
  dependsOn: string[];
  /** The rule the part was made under; present on settle and writeOff. */
  rule?: { incrementMinor: number; mode: 'nearest' | 'up' | 'down' };
}

export interface Payment {
  id: string;
  /** The store's payment record id for a leg it already holds */
  storePaymentId?: string;
  /** A leg the store already holds: never removed or moved, only sent back with its storePaymentId */
  locked?: true;
  /** A leg copied from a refused order when it was reopened (reopenRefusedOrder): its money was already taken, so tender keeps it. Draft-only: finalize drops it. */
  reopened?: true;
  method: string;
  /** The payment method's own id on the platform, kept for labels and takings (`legMethodId`); `method` decides cash. */
  methodId?: string;
  /** The capture mode of the method that took this leg (`PaymentMethodDescriptor.capture.mode`); absent means manual. Set by `collectTerminalLeg`, or passed to `addTender`; an empty or over-32-character mode is kept as `'unknown'`, which counts as non-manual. The till voids a non-manual leg only while it is pending. */
  captureMode?: string;
  /** A server-capture leg's payment intent, from the reader collect's `providerRefs.paymentIntentId` (desk ruling A, 4 Dec 2026); 1 to 255 characters, no NUL. */
  paymentIntentId?: string;
  /** Draft-only, never sent. Finalize copies it to releasedPayments on the stored order. */
  release?: { reason: string; approvedBy: string; approvedByName?: string; at: string; status: 'pending' | 'authorized' };
  /** A cancel sent for this server leg threw or answered cancelled: an authorized read must never record it captured (ruling B, the capture rule, desk 4 Dec 2026). Set by collectTerminalLeg/settleTerminalLeg and the held Void (before its reader cancel) through barPaymentCapture, and by cancelReopenedHold before its void. Cleared only by liftPaymentCaptureBar on a reopened leg whose provider answers already_captured or payment_recorded (#1905); a live leg's bar is never cleared. */
  captureBarred?: true;
  /** The provider reported money taken but the till did not record it. Draft-only, never sent, never counted. */
  providerTaken?: true;
  /** Absent means captured; only captured legs count toward paidMinor. */
  status?: PaymentLegStatus;
  /** The reader took `chargedMinor` instead of `amountMinor`: less (#1662) or more (desk 2 Dec 2026). The leg stays pending until the partial is resolved. */
  partial?: {
    chargedMinor: number;
    status: 'captured' | 'authorized';
    providerRefs: Record<string, unknown>;
    reference?: string;
    resolution?: 'voided' | 'refunded';
    /** Who resolved the partial and when; set together with `resolution`. */
    resolvedBy?: string;
    resolvedAt?: string;
  };
  // A cash leg taken at Take records the amount applied here, with `tenderedMinor` and `changeMinor`. A leg without
  // `tenderedMinor` (from `setTender` or an old draft) records the full amount handed over, and finalize nets it; a reopened leg carries the stored, already netted amount.
  amountMinor: number;
  tenderedMinor?: number;
  changeMinor?: number;
  reference?: string;
  /** The units of each line (`String(line id)`) this leg paid for, set when it was taken with unit picks (#1133). Absent for a leg taken by amount. */
  units?: Readonly<Record<string, number>>;
  /** When the till recorded the leg (an ISO 8601 instant). Absent on store-held legs and on legs from before 4.2. */
  takenAt?: string;
  /** The register session the leg was taken in (money suspect S3): its cash counts there, not in the order's session. */
  sessionId?: string;
  /** The register the till was on when it took the leg with no session known. Only names the leg on a closure (ADR-107); it counts nothing. */
  noSessionRegisterId?: string;
  /** Set only by reopening a refused order whose payment had it: completing the sale again keeps it whatever the store then declares (ADR-107). */
  sentWithoutSession?: true;
  /** Every session the sale was completed in while it held this payment, sent without a session: in order, each once. Its money goes back only when all of them are the open session. Never sent to a store. */
  soldInSessionIds?: readonly string[];
}

export function hasUnresolvedPartial(payment: Pick<Payment, 'partial'>): boolean {
  return payment.partial !== undefined && payment.partial.resolution === undefined;
}

/** The sale's own addresses (VP-5.2 D1): what is taxed, stored and sent; never written to the customer. */
export interface SaleAddresses { billing?: CustomerAddress; shipping?: CustomerAddress }
/** Where the sale's addresses came from: the picked customer, or typed in at the till. */
export type SaleAddressSource = 'customer' | 'entered';
/** What `taxContextFor` is called with: the picked customer (as before), a guest's addresses, or null. */
export type SaleTaxInput = { billing?: CustomerAddress; shipping?: CustomerAddress } | null;

export interface CustomerSummary {
  id: string;
  name: string;
  email?: string;
  /** A picked customer's addresses (a `Customer` carries them): kept on the open sale for its tax location, and sent at
   *  order.create 8 when the sale was taxed on one of them (#722). */
  billing?: CustomerAddress;
  shipping?: CustomerAddress;
  /** The sale's tax ids (ADR-092 6a): set with `useSale().setTaxIds`, parked with the draft, stored on the order and sent
   *  at order.create 12 without `label`. A picked customer's own (`Customer.taxIds`) may be passed in `setCustomer`, which refuses a list `setTaxIds` would refuse. */
  taxIds?: CustomerTaxId[];
  /** Set by `useSale`, never by a caller, and only for a store with `customerTaxIdsCopied`: `'customer'` is the customer's own
   *  list, not touched on this sale (the store copies it); `'sale'` is a list set on this sale, also an empty one. */
  taxIdSource?: 'customer' | 'sale';
}

export interface PaymentMethod {
  id: string;
  label: string;
  icon?: string;
  requiresReference?: boolean;
}

export interface AddLineInput {
  id?: string; // a restored line's own (#742), used when the line does not merge; a taken id throws
  productId: string;
  /** A kept store line: never merged */
  storeLineId?: string;
  /** Add as its own line: never merged into an equal line (a draft's lines restore one for one). */
  separate?: true;
  custom?: true;
  /** Custom lines only (ADR-099); a non-custom line throws. */
  virtual?: true;
  /** Custom lines only (ADR-099); a non-custom line throws. */
  downloadable?: true;
  taxStatus?: 'taxable' | 'none';
  variantId?: string;
  /** The stock pool to carry on a new non-custom line. */
  stockPoolId?: string;
  /** Reopened unknown_variant only: the catalogue reports this line's variant gone (reopenRefusedOrder's variantGone);
   * complete() refuses with REOPEN_LINE_UNAVAILABLE while such a line remains. Never finalized or sent. */
  unavailable?: true;
  name: string;
  /** The variant's chosen options, name to value (#495). */
  attributes?: Record<string, string>;
  /** The names in attributes the cashier picked for the variant's "Any" option groups (#495); absent when none. */
  anyAttributes?: string[];
  sku?: string;
  imageUrl?: string;
  unitPrice: Money & { taxInclusive?: boolean }; // currency must equal the order currency; taxInclusive wins over the order's pricesIncludeTax
  /** The unit price was typed on the till (LineItem.typedPrice); ignored on a custom line, and when the line merges. */
  typedPrice?: true;
  regularUnitPriceMinor?: number; // the catalogue's regular unit price, integer minor units in unitPrice's tax mode (ADR-077 d3)
  quantity?: number;          // default 1
  taxRates?: Array<{ code?: string; ratePpm: number }>; // default: [{ ratePpm: taxContext's rate for taxClass }]
  taxClass?: string;          // the product's tax class (ProductTraits.getTaxClass); ignored when taxRates is given
}
