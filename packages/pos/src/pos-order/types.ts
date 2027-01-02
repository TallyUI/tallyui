import type { CommandError, CommandServerRefs, CommandWarning, OrderAddress, OrderCreateEnvelope, OrderCreateLine, OrderCreateTaxExemptReason, PaymentMethodKind, TaxRounding } from '@tallyui/core';
import type { CashRounding, DisplayTotals, FeeLine, ShippingLine } from '../order/types';
import type { HoldEndReason, PayBackKind } from './pay-back';

export type PosOrderSyncStatus = 'pending' | 'applied' | 'rejected';

export type PosOrderPaymentOutcome = { paymentId: string; at: string } & (
  | { state: 'captured' }
  | { state: 'failed'; holdReleased: boolean }
);

export interface PosOrderReleasedPayment {
  id: string; amountMinor: number; reference?: string; methodId?: string; status: 'pending' | 'authorized';
  reason: string; approvedBy: string; approvedByName?: string; releasedAt: string;
}

export type PosOrderLocalWarning = { code: 'customer_omitted'; field: 'email' | 'id' }
  | { code: 'payment_reference_dropped'; paymentId: string };
/** The outbox's server-failure state for a pending order, kept so a restart restores it. */
export interface PosOrderServerFailures {
  /** The stuck clock's start in ms: the outbox's virtual start, which leaves out offline gaps. */
  since: number;
  /** The latest server-answered failure reason. */
  reason: string;
  /** The order failed when sent alone (as a probe or while isolated), so it is retried alone. */
  isolated: boolean;
}

/** A WooCommerce coupon on the stored order (ADR-077 d2): its figures are the order builder's coupon replay. */
export interface PosOrderCoupon {
  code: string; // lower-case code
  couponId: string; // the connector's coupon id, as a string
  discountMinor: number; // the coupon's discount, ex tax, in integer minor units
  discountTaxMinor: number; // its tax, in integer minor units
  carried?: true;
  /** Present only on a store-priced coupon (#790), in stored `lines` order, with no zero entries unless a carried amountMinor is non-zero;
   * absent on WooCommerce replay coupons and on every order stored before schema 13. */
  lines?: PosOrderCouponLine[];
}

export interface PosOrderCouponLine {
  lineId: string; // the stored line's id
  discountMinor: number; // tax-exclusive, integer minor units
  discountTaxMinor: number; // integer minor units
  amountMinor?: number;
}

export interface PosOrderLine {
  id: string;
  /** The store's id of a kept line (ADR-090); absent on a line added at the till. */
  storeLineId?: string;
  productId: string;
  variantId?: string;
  custom?: OrderCreateLine['custom'];
  taxStatus?: 'taxable' | 'none';
  name: string;
  sku: string;
  /** The SKU the line was added with, recorded only when the cashier edits the line's `sku` (pos_orders v18, ADR-092); absent means `sku` is the catalogue's. */
  catalogueSku?: string;
  quantity: number;
  unitPriceMinor: number;
  /** A cashier typed this price (ADR-110). Kept so a reopened sale knows it; never sent to a store, never printed. */
  typedPrice?: true;
  /** The chosen variation attributes, name to value (pos_orders v9, #495). */
  attributes?: Record<string, string>;
  /** The names in attributes the cashier picked for the variant's "Any" option groups (#495); absent when none. */
  anyAttributes?: string[];
  /** The catalogue's regular unit price, in the line's own tax mode like `unitPriceMinor` (pos_orders v9, ADR-077 d2). */
  regularUnitPriceMinor?: number;
  /** Line discounts plus the allocated order-discount share, in the line's own tax mode (ADR-062). */
  discountMinor: number;
  netMinor: number;
  netMicros?: string;
  taxLines: Array<{ code?: string; ratePpm: number; taxMicros: string }>;
  /** An exempt sale's line rates from its taxed twin; only reopen reads it. */
  taxedRates?: Array<{ code?: string; ratePpm: number }>;
  /** This line's own tax mode; set only when it was converted from the store's (ADR-038 amendment). */
  taxInclusive?: boolean;
}

/** A change of a payment's method the store has not confirmed (`correctTender`). */
export interface PosOrderTenderCorrection {
  commandId: string; method: PaymentMethodKind; methodId: string;
  by: string; byName?: string; approvedBy?: string; approvedByName?: string; at: string;
  /** The change was asked for again, so an answer "nothing was sent" to the first request proves nothing. */
  repeated?: true;
}
/** What a payment was before a change of method the store confirmed. */
export interface PosOrderCorrectedTender {
  method: PaymentMethodKind; methodId?: string; reference?: string;
  /** What the customer gave, for a payment that was cash. */
  tenderedMinor?: number;
  by: string; byName?: string; approvedBy?: string; approvedByName?: string;
  /** When the change was asked for. */
  at: string;
  /** The store's id of the payment that stands since this change. */
  storePaymentId: string;
}

export interface PosOrderPayment {
  id: string;
  /** The store's id of a payment already on the order (ADR-090): a captured leg, never re-taken. Sent as `order.update`'s `paymentId`. */
  storePaymentId?: string;
  /** The attempt that recorded this leg on the store's order-pay page. Page legs carry no session and count
   * in their order's session. Page cash is held while the order has none. */
  orderPayAttemptId?: string;
  /** Local only, when sessions were enabled at application. */
  orderPayRegisterId?: string;
  method: PaymentMethodKind;
  /** The payment method's own id on the platform, kept for labels and takings (`legMethodId`); `method` decides cash. */
  methodId?: string;
  amountMinor: number;
  tenderedMinor?: number;
  changeMinor?: number;
  /** What the till paid back on this leg when a reopened `unknown_variant` sale lost a line (uvp, desk ruling Q1 5 Dec 2026), ≥ 1; never sent. pos_orders v29. */
  paidBackMinor?: number;
  /** How it was paid back: `cash_returned` from the drawer, or `terminal_refund_owed` for the cashier to refund on the terminal. Recorded once; nothing prompts a second payout. pos_orders v29. */
  paidBackKind?: PayBackKind;
  /** Amount that left a reopened sale's held card leg when it ended, ≥ 1; never sent; pos_orders v30. */
  holdCancelledMinor?: number;
  /** How the hold ended, written with holdCancelledMinor. Older rows lack this field and read as 'cancelled' through readHoldEndReason.
   * No schema bump: payment items accept undeclared properties, like a line's taxInclusive. */
  holdEndReason?: HoldEndReason;
  reference?: string;
  /** When the till recorded the leg (`Payment.takenAt`); absent on store-held and older legs. */
  takenAt?: string;
  /** The session the leg was taken in (`Payment.sessionId`, S3); absent means the order's session. */
  sessionId?: string;
  /** The register that took the leg with no session known (`Payment.noSessionRegisterId`); never sent. pos_orders v37. */
  noSessionRegisterId?: string;
  /** The till told the store that no session holds this payment (`countedSessionOf`). Written when the sale completes, never later. pos_orders v38. */
  sentWithoutSession?: true;
  /** Every session the sale was completed in while it held this payment, before this order (`Payment.soldInSessionIds`), in order, each once; a session already closed at that completion (`lateSessionId`) is one of them. Its money goes back only when they and this order's are all the open session (`payBackSessionOf`). Never sent to a store. pos_orders v38. */
  soldInSessionIds?: readonly string[];
  /** 'server' for a leg the store's server captures (desk ruling A, 4 Dec 2026); another mode when a reader took the payment, kept so
   * its method is not changed by hand; absent on a payment recorded by hand and on one stored before this. pos_orders v27. */
  captureMode?: string;
  /** A server leg's payment intent from the reader collect, 1 to 255 characters; never sent (desk ruling A). pos_orders v27. */
  paymentIntentId?: string;
  /** A change of method the store has not confirmed; the payment still counts under its own `method`.
   * No schema bump: payment items accept undeclared properties. */
  correction?: PosOrderTenderCorrection;
  /** What it was before each confirmed change of method, oldest first. No schema bump, as for `correction`. */
  correctedFrom?: readonly PosOrderCorrectedTender[];
}

export interface PosOrder {
  id: string;
  /** The sale order's id (the builder's), set by finalizeOrder (pos_orders v7, ADR-072): support traceability from a draft or preview to this stored order. Never sent, never printed. */
  saleId?: string;
  /** The store order this sale reopened (ADR-090); the outbox sends such a row as `order.update`, never `order.create`. */
  storeOrderId?: string;
  /** The store's revision of that order as the reopen left it (ADR-090). */
  baseRevision?: string;
  createdAt: string;
  /** The time sent to the store in place of `createdAt` after a Retry of a sale refused for its time (#3593, pos_orders v39); `createdAt` never changes. */
  sendAt?: string;
  currency: string;
  pricesIncludeTax: boolean;
  lines: PosOrderLine[];
  /** pos_orders v9, ADR-077 d2; present only on a sale with coupons */
  coupons?: PosOrderCoupon[];
  fees?: Array<FeeLine & {
    /** vendurepos 2.10b and #1391: the charge as the cashier entered it, kept whenever its mode differs from `pricesIncludeTax` (never under `woocommerce` granularity, #1392). `sent` marks an entry order.create sends as `amountMinor` + `amountIncludesTax`, set only for a store whose connector declared `chargeTaxMode` at finalize. Without `sent`, the charge is sent in the order's mode, as stored. */
    entered?: { amountMinor: number; amountIncludesTax: boolean; sent?: true };
    /** The differing entry from an exempt sale's taxed twin; only reopen reads it. */
    taxedEntry?: { amountMinor: number; amountIncludesTax: boolean };
    /** The store's id of a kept fee or shipping line, in the same id space as lines (ADR-090). */
    storeLineId?: string;
  }>;
  shipping?: Array<ShippingLine & {
    /** vendurepos 2.10b and #1391: the charge as the cashier entered it, kept whenever its mode differs from `pricesIncludeTax` (never under `woocommerce` granularity, #1392). `sent` marks an entry order.create sends as `amountMinor` + `amountIncludesTax`, set only for a store whose connector declared `chargeTaxMode` at finalize. Without `sent`, the charge is sent in the order's mode, as stored. */
    entered?: { amountMinor: number; amountIncludesTax: boolean; sent?: true };
    /** The differing entry from an exempt sale's taxed twin; only reopen reads it. */
    taxedEntry?: { amountMinor: number; amountIncludesTax: boolean };
    /** The store's id of a kept fee or shipping line, in the same id space as lines (ADR-090). */
    storeLineId?: string;
  }>;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  /** What is owed back on a reopened sale, in minor units: the locked store legs beyond the new total (pos_orders v15, ADR-090), or the till legs paid back on a reopened unknown_variant sale (uvp). Written on every store reopen (0 when nothing is due) and on every pay-back sale; absent on any other till sale. */
  refundDueMinor?: number;
  payments: PosOrderPayment[];
  /** ADR-094: the cash rounding entries, keyed by this order's payment ids and counted in totalMinor. Absent when empty. */
  cashRoundings?: CashRounding[];
  /** pos_orders v24: present only on a tax-exempt sale. */
  taxExempt?: true;
  /** Staff-only (pos_orders v25); sent at order.create 13; never on a receipt or a display. */
  taxExemptReason?: OrderCreateTaxExemptReason;
  /** `billing` and `shipping` (#722) are frozen copies of the customer's addresses, stored only with `taxAddress`. */
  customer: { id?: string; name?: string; email?: string; billing?: OrderAddress; shipping?: OrderAddress;
    /** The sale's tax ids (pos_orders v18, ADR-092), sent at order.create 12; `label` is kept on the till and is not sent. */
    taxIds?: Array<{ type: string; value: string; country?: string; label?: string }>;
    /** Whose list `taxIds` is (pos_orders v36), stored only for a store with `customerTaxIdsCopied`: `'customer'` is not sent, `'sale'` is sent also when empty. */
    taxIdSource?: 'customer' | 'sale' } | null;
  /** The customer address the sale was taxed on (#722), sent as order.create 8's `taxAddress`; absent: the store's base. */
  taxAddress?: 'billing' | 'shipping';
  /** The sale's note; sent as order.create version 7's `note` (ADR-083), cut to ORDER_NOTE_MAX when frozen. */
  note?: string;
  /** The order's custom fields (pos_orders v18, ADR-092), sent at order.create 12 in this order. */
  meta?: Array<{ key: string; value: string }>;
  registerId?: string;
  /**
   * The register session the sale was taken in (ADR-032): its closure counts this order.
   * Sent at `order.create` version 3 as the payload's `sessionId` (the stamped or late session, one field).
   */
  sessionId?: string;
  /** The closed session whose closure already counted this sale: set by finalize on an after-close reopen (ADR-077), which then joins no session. */
  countedInClosureOf?: string;
  /**
   * The open register session an uncertain card answer was carried to (#1741 ruling 2, to-check part B): set by the order
   * outbox when a `payment_capture_uncertain` answer lands after the leg's own session closed. That session's cards to check
   * count the order's uncertain legs; nothing else (sales, expected, tax, count) moves. Local only, never sent.
   */
  toCheckSessionId?: string;
  /**
   * Set only by `useSale`'s late-sale path (ADR-032): the session the sale was taken for, which
   * refused the stamp after the money was taken. Such an order has no `sessionId`, so no closure
   * counts it. Sent at `order.create` version 3 as the payload's `sessionId` (the stamped or late session, one field).
   */
  lateSessionId?: string;
  /**
   * The order.create version every attempt under this `commandId` goes out at: the outbox records it before the first
   * send, and lowers it only on a downgrade (ADR-065 amendment). Absent means this command has not been sent yet.
   * A same-command requeue keeps the version and commandId and clears the attention mark.
   */
  sentVersion?: OrderCreateEnvelope['version'];
  /** The version first tried, before the downgrade (the order's audit). */
  downgradedFrom?: OrderCreateEnvelope['version'];
  /** ADR-065: the receipt's display figures, in integer minor units of `currency` at `exponent`. */
  display?: DisplayTotals & { currency: string; exponent: number };
  /** ADR-065: tax by rate, named as `taxLinesByRate` names them (`amountMinor` is the tax). */
  taxByRate?: Array<{ ratePpm: number; code?: string; label?: string; netMinor: number; amountMinor: number; grossMinor: number }>;
  /**
   * The tax rounding the figures were computed with (#287), frozen at finalize; the till's own record, never sent.
   * Version 6's migration sets the default on every older row.
   */
  taxRounding: TaxRounding;
  cashierRef?: string;
  /** The store's cashier check id the till echoes at order.create 15 (1 to 255 characters); absent when the host passed none. */
  cashierCheckId?: string;
  syncStatus: PosOrderSyncStatus;
  commandId: string;
  serverRefs?: CommandServerRefs;
  warnings?: CommandWarning[];
  /** Later store answers for warned payments, oldest first. */
  paymentOutcomes?: PosOrderPaymentOutcome[];
  /** Last change to a capture outcome or first failure. */
  captureChangedAt?: string;
  /** The latest `takenAt` of the payments with a `noSessionRegisterId`; absent when none. Never sent. pos_orders v37. */
  noSessionTakenAt?: string;
  /** The latest time of this till's payments that count in a session other than `sessionId` (`otherSessionTakenAt()`); absent when none. Never sent. pos_orders v40. */
  otherSessionTakenAt?: string;
  localWarnings?: PosOrderLocalWarning[];
  /** Staff-only release records, never sent, printed or counted as payments. */
  releasedPayments?: PosOrderReleasedPayment[];
  serverFailures?: PosOrderServerFailures;
  error?: CommandError;
  updatedAt: string;
  /** When the till reopened this refused order as a parked sale (ADR-077 d4b). Needs attention keeps it until its finalized successor is in the list (`replacedOrderIds`), and it stays as the record of the refusal. */
  reopenedAt?: string;
  /** The commandId whose refusal the cashier marked handled (tally-woo 03, ADR-092 6f); the logic comes in a later PR. */
  attentionHandledFor?: string;
  /** How the till settled the order the store created before it refused this sale (#1101); see `PosOrderStoreSettlement`. */
  storeSettlement?: PosOrderStoreSettlement;
}

/**
 * The till's settlement of a refused sale's store order (#1101, `storeOrderLeft`). `attemptId` names the attempt and is
 * kept while `state` is `sending`, so a repeat after a lost answer is the same attempt. `at` is the instant of the last
 * write. `storeStatus` is the store's status word (done, changed), `capturedMinor` what the store shows captured
 * (changed), `code` and `message` the store's refusal (refused), for the sync log, never shown to the cashier.
 * `payments` and `closeId` are for kind `pay`. A `reverse` keeps its store payment and void command ids in `legs`, with `done` on confirmed voids.
 */
export type PosOrderStoreSettlement = {
  kind: 'cancel' | 'pay' | 'reverse';
  state: 'sending' | 'done' | 'changed' | 'refused' | 'gone';
  attemptId: string;
  at: string;
  storeStatus?: string;
  capturedMinor?: number;
  code?: string; message?: string;
  payments?: { id: string; method: string; amountMinor: number; tenderedMinor?: number; done?: boolean }[];
  closeId?: string;
  legs?: { paymentId: string; commandId: string; done?: boolean }[];
};
