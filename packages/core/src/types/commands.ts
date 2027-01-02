/** Supported command operation. */
export type CommandType = 'order.create';

/** Client command with a stable idempotency key and typed payload. */
export interface CommandEnvelope<P = unknown> {
  id: string; // UUIDv7, the idempotency key; never reused
  type: CommandType;
  /** 3 when the order carries ADR-065's `display` and `taxByRate` (the store accepts 3), else 2 when discounted, else 1;
   *  4 is 3 with every `discountMinor` tax-exclusive, built only when capped at 4 or more (#286).
   *  5 is 4 plus fees, shipping and custom lines (ADR-075), sent only for an order that has one.
   *  6 is 5 plus coupons, regular prices, line attributes and Any picks (ADR-077, #495), sent only for an order that has one.
   *  7 is 6 plus the sale's `note` (ADR-083), sent only for an order that has one.
   *  8 is 7 plus `taxAddress` and the customer's addresses (#722), sent only for a sale taxed on the customer's address.
   *  9 is 8 plus each coupon's per-line amounts (`coupons[].lines`, #790), sent only when every coupon carries them; it needs no `taxAddress`.
   *  11 is 10 plus the customer's addresses on a sale with no taxAddress, as informational fields (ADR-086 d2 amended).
   *  12 is 11 plus the customer's tax ids, a catalogue line's edited SKU and order meta, as informational fields (ADR-092).
   *  13 is 12 plus taxExemptReason, a staff-only reason on a tax-exempt sale.
   *  14 is 13 plus a custom line's `virtual` and `downloadable`, informational (ADR-099).
   *  15 is 14 plus the optional cashierCheckId, carried only when the sale has one.
   *  16 is 15 plus a line quantity that may be a fraction on the 10^-6 grid (ADR-091); a whole-number sale never needs 16.
   *  17 adds the session that took a payment. */
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17;
  payload: P;
  createdAt: string; // ISO 8601, client clock
  deviceId: string;
  attempt: number; // 1-based, informational
}

/** The register commands (ADR-068); each versions on its own, from 1. */
export type RegisterCommandType = 'register.session.open' | 'register.session.transition'
  | 'register.movement.record' | 'register.movement.void' | 'register.closure.submit';
/** A register command's envelope: the same fields as CommandEnvelope, with its own type and a numeric version. */
export type RegisterCommandEnvelope<P = Record<string, unknown>> =
  Omit<CommandEnvelope<P>, 'type' | 'version'> & { type: RegisterCommandType; version: number };
/** Any command a transport can carry. */
export type AnyCommandEnvelope = CommandEnvelope<unknown> | RegisterCommandEnvelope<unknown> | OrderRefundEnvelope<unknown> | OrderReopenEnvelope<unknown> | OrderUpdateEnvelope<unknown>;

/** A line's refunded quantity and restock choice (ADR-080). */
export interface OrderRefundLine { orderLineId: string; quantity: number; restock: boolean }
/** An online refund against an order, attributed to the refunding session (ADR-080). */
export interface OrderRefundPayload {
  clientRefundId: string; orderId: string; clientOrderId?: string; lines: OrderRefundLine[];
  shippingMinor: number; adjustmentMinor: number; totalMinor: number;
  /** order.refund v2+ (ADR-080 amendment 4): the sale's cash rounding (ADR-094), signed as stored, on the refund that takes every line's whole remaining quantity; already counted in totalMinor, never in adjustmentMinor. Absent on v1 and when the sale has none. */
  cashRoundingMinor?: number;
  destination: 'original_method' | 'cash'; reason: string;
  registerId: string; sessionId: string; cashierRef?: string; createdAt: string;
  /** order.refund version 3: the store-issued cashier check id the till echoes, opaque, 1 to 255 characters; independent of cashierRef. */
  cashierCheckId?: string;
}
/** An order.refund command with the shared idempotency envelope (ADR-080). */
export type OrderRefundEnvelope<P = OrderRefundPayload> =
  Omit<CommandEnvelope<P>, 'type' | 'version'> & { type: 'order.refund'; version: 1 | 2 | 3 };
declare const orderRefundWire: unique symbol;
/** A connector's store-unit order.refund payload (#2331): built once, when the command is built, and sent in place of the ISO payload on every send of that command id. Only a connector's builder makes one (vendureRefundToStore); never build one on a resend. */
export type OrderRefundWire = Readonly<Record<string, unknown>> & { readonly [orderRefundWire]: true };
/** The server's refund total, tender attribution and platform refunds (ADR-080). */
export interface OrderRefundResult {
  totalMinor: number;
  byMethod: Record<string, number>;
  /** Payments made on the store's own payment page, keyed by their byMethod key. cash is true when the money went into the till's drawer.
   * Amounts stay in byMethod. An empty name falls back to methodId. Absent when the store sends none. */
  pageMethods?: Record<string, { methodId: string; name: string; cash: boolean }>;
  /** #1914: the part of totalMinor refunded to a payment the store took itself (e.g. a web order paid online), outside every till tender. Never a byMethod key and never in drawer figures (expected per tender, refund totals); Σ byMethod + ownPaymentMinor = totalMinor. Absent when the store sends none. */
  ownPaymentMinor?: number;
  /** Parts the store could not return, outside totalMinor, byMethod and refunds. Absent when nothing is owed.
   * Never present together with ownPaymentMinor above 0. */
  owed?: Array<{ paymentId: string; methodId: string; totalMinor: number; message?: string }>;
  /** The platform refunds created, summing to totalMinor. Empty only for a stock-only return: totalMinor 0 and byMethod {} (ADR-080, #1330). */
  refunds: Array<{ id: string; paymentId: string; totalMinor: number; state: string }>;
}
/** What the store's own refunds say about one order.refund whose answer the till never got. */
export type OrderRefundReading =
  /** The store made this refund. */
  | { kind: 'found'; refund: OrderRefundResult }
  /** The store has no such refund, and the same command may be sent again. Not with `refundedSince`: the same reading
   * shows a refund of the order that was not there when this one was built, so this command is not sent again (#3417). */
  | { kind: 'absent'; refundedSince?: true }
  /** The store has no such refund, and the command is given up: a new attempt needs a new id. */
  | { kind: 'released'; error: CommandError }
  /** Not settled: the store could not be read, or a refund there may be this one. Nothing is sent. */
  | { kind: 'unknown'; reason: string };
/** Whether the store shows a refund of the order that was not there when this refund was built (#3417). `unknown`: the order could not be read. */
export type OrderRefundedSince = 'no' | 'yes' | 'unauthorized' | 'unknown';
/** Per-command refund refusals (ADR-080 decision 5). */
export type OrderRefundRejectionCode = 'nothing_to_refund' | 'quantity_exceeds' | 'amount_mismatch'
  | 'order_state' | 'not_till_order' | 'forbidden' | 'no_open_session';
/** Lines exceeding the server's refundable quantities (ADR-080). */
export interface OrderRefundQuantityExceedsData { lines: Array<{ orderLineId: string; quantity: number; refundableQuantity: number }> }
/** The till's expected refund and the server's computed amount (ADR-080). */
export interface OrderRefundAmountMismatchData { expectedMinor: number; serverMinor: number }
/** The order state preventing a refund (ADR-080). */
export interface OrderRefundOrderStateData { state: string }
/** The session that is not open on the refunding register (ADR-080). */
export interface OrderRefundNoOpenSessionData { sessionId: string }

/** An online reopen against a store order, attributed to the cashier and register (ADR-090). */
export interface OrderReopenPayload {
  orderId: string; clientOrderId?: string; baseRevision?: string;
  cashierRef: string; registerId: string; storeId?: string; createdAt: string;
}
/** An order.reopen v1 command with the shared idempotency envelope (ADR-090). */
export type OrderReopenEnvelope<P = OrderReopenPayload> =
  Omit<CommandEnvelope<P>, 'type' | 'version'> & { type: 'order.reopen'; version: 1 };
/** The reopened order's server identity, status and revision (ADR-090). */
export interface OrderReopenResult { orderId: string; status: string; revision?: string }
/** Per-command reopen refusals (ADR-090). */
export type OrderReopenRejectionCode = 'payment_in_motion' | 'order_state' | 'revision_conflict' | 'forbidden';
/** The payment or attempt preventing a reopen (ADR-090). */
export interface OrderReopenPaymentInMotionData { paymentId?: string; attemptId?: string }
/** The order state preventing a reopen and the store's refusal code (ADR-090). */
export interface OrderReopenOrderStateData { state: string; storeCode?: string }

/** A kept line's store order-item id, absent on a new line (ADR-090). */
export type OrderUpdateLine = OrderCreateLine & { storeLineId?: string };
/** A kept fee's store order-item id, absent on a new fee (ADR-090). */
export type OrderUpdateFee = OrderCreateFee & { storeLineId?: string };
/** A kept shipping charge's store order-item id, absent on a new charge (ADR-090). */
export type OrderUpdateShipping = OrderCreateShipping & { storeLineId?: string };
/** A payment already on the order carries its store id and is never re-taken (ADR-090). */
export type OrderUpdatePayment = OrderCreatePayment & { paymentId?: string };
/** The reopened sale's whole new state, checked by its named order.create version (ADR-090). */
export interface OrderUpdatePayload extends Omit<OrderCreatePayload, 'lines' | 'payments' | 'fees' | 'shipping'> {
  orderId: string; baseRevision?: string; createVersion: OrderCreateEnvelope['version'];
  lines: OrderUpdateLine[]; payments: OrderUpdatePayment[];
  fees?: OrderUpdateFee[]; shipping?: OrderUpdateShipping[];
}
/** An order.update v1 command with the shared idempotency envelope (ADR-090). */
export type OrderUpdateEnvelope<P = OrderUpdatePayload> =
  Omit<CommandEnvelope<P>, 'type' | 'version'> & { type: 'order.update'; version: 1 };
/** Per-command update refusals; payment_in_motion reuses OrderReopenPaymentInMotionData (ADR-090). */
export type OrderUpdateRejectionCode = 'payment_in_motion' | 'reopen_required' | 'revision_conflict';
/** The order status preventing an update until it is reopened (ADR-090). */
export interface OrderUpdateReopenRequiredData { orderStatus: string }

/** An order.create envelope: 5 is 4 plus fees, shipping and custom lines (ADR-075), sent only for an order that has one.
 * 6 is 5 plus coupons, regular prices, line attributes and Any picks (ADR-077, #495).
 * 7 is 6 plus the sale's note (ADR-083). 8 is 7 plus `taxAddress` and the customer's addresses (#722).
 * 9 is 8 plus each coupon's per-line amounts (`coupons[].lines`, #790), sent only when every coupon carries them; it needs no `taxAddress`.
 * 11 is 10 plus the customer's addresses on a sale with no taxAddress, as informational fields (ADR-086 d2 amended).
 * 12 is 11 plus the customer's tax ids, a catalogue line's edited SKU and order meta, as informational fields (ADR-092).
 * 13 is 12 plus taxExemptReason, a staff-only reason on a tax-exempt sale.
 * 14 is 13 plus a custom line's `virtual` and `downloadable`, informational (ADR-099).
 * 15 is 14 plus the optional cashierCheckId, carried only when the sale has one.
 * 16 is 15 plus a line quantity that may be a fraction on the 10^-6 grid (ADR-091); a whole-number sale never needs 16.
 * 17 adds the session that took a payment. */
export type OrderCreateEnvelope = CommandEnvelope<OrderCreatePayload> & { type: 'order.create'; version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 };

/** Outcome of processing a command. */
export type CommandStatus = 'applied' | 'duplicate' | 'rejected';

/** Server order identifiers and authoritative total. */
export interface CommandServerRefs {
  orderId: string;
  displayId?: string;
  totalMinor: number;
}

/**
 * Non-fatal discrepancies reported while processing a command. A server may send codes not
 * listed here (a newer contract); readers go through `knownWarnings`, which drops them, and a
 * warning never rejects a sale.
 */
export type CommandWarning =
  | {
      code: 'total_mismatch'; expectedMinor: number; serverMinor: number;
      /**
       * Present if and only if the server added an untaxed rounding surcharge so its total
       * matches the till's; signed, in minor units, `expectedMinor - serverMinor`, where
       * `serverMinor` is the platform's total before the bridge.
       */
      bridgeMinor?: number;
    }
  | {
      /**
       * One per variant this sale took below zero stock. `quantity` is the units of this sale that
       * stock did not cover (medusapos plugin 0.2.0 and later), a fraction on the 10^-6 grid when the line's quantity was (version 16); older servers sent the variant's
       * whole shortfall under the same field.
       */
      code: 'insufficient_stock'; variantId: string; quantity: number;
    }
  | {
      /**
       * One warning per tax rate whose tax differs by more than the server's rounding tolerance
       * (order.create v3 only); `expectedMinor` is the till's `taxByRate[].taxMinor` for that
       * rate and `serverMinor` the platform's tax for it.
       */
      code: 'tax_rate_mismatch'; ratePpm: number; expectedMinor: number; serverMinor: number;
    }
  /**
   * The sale's `customerId` (1 to 64 characters) was unknown, deleted or in another channel, so
   * the sale was kept as a guest sale rather than held (ADR-070).
   */
  | { code: 'customer_ignored'; customerId: string }
  /** The store recorded the sale or refund but did not accept its cashierCheckId (expired, unknown or another cashier's).
   * Never a refusal of the command; the store keeps the note. Not shown on the attention list: the cashier cannot act on it. */
  | { code: 'cashier_check_refused'; cashierCheckId: string; reason: string }
  /**
   * The order named a session the store did not hold when it applied the order (register v2).
   * The store keeps the id on the order, and an open or alias that arrives later counts it.
   * It does not mean the session was abandoned.
   */
  | { code: 'register_session_unknown'; sessionId: string }
  /**
   * One warning per sale, never a refusal: each of the till's figures that differs from the
   * server's own computation, once, with both values (#257). `total_mismatch` stays separate.
   * `parseCommandResult` refuses a `field` it doesn't know; `knownWarnings` keeps it (a newer
   * store's figure), so the type admits any non-empty string besides the three names.
   */
  | {
      code: 'figures_mismatch';
      fields: Array<{ field: 'subtotalMinor' | 'taxMinor' | 'discountMinor' | (string & {}); tillMinor: number; serverMinor: number }>;
    }
  /**
   * One warning per sale, never a refusal: each line figure that differs from the server's own computation,
   * once per (line, figure), with both values. `lineId` is the line's order.create `clientLineId`.
   * `figures_mismatch` stays the order-level one. `parseCommandResult` refuses a `field` it doesn't know;
   * `knownWarnings` keeps it (a newer store's figure).
   */
  | {
      code: 'line_figures_mismatch';
      lines: Array<{ lineId: string; field: 'subtotalMinor' | 'taxMinor' | 'discountMinor' | 'totalMinor' | (string & {}); tillMinor: number; serverMinor: number }>;
    }
  /**
   * The store recorded the sale but could not capture this card payment (#1741): the order is unpaid. `holdReleased`
   * true means the authorization was cancelled; false means a hold may stay on the card until it expires.
   * `clientPaymentId` is the payment's order.create `clientPaymentId`.
   */
  | { code: 'payment_capture_failed'; clientPaymentId: string; paymentIntentId: string; holdReleased: boolean }
  /**
   * The store recorded the sale but does not know whether this card payment was captured (a timeout or a server
   * error, #1741): the order is unpaid and the hold is still on; an admin checks the payment provider.
   */
  | { code: 'payment_capture_uncertain'; clientPaymentId: string; paymentIntentId: string };

/** Error reported when a command is rejected. */
export interface CommandError {
  code: string;
  message: string;
  /** A refusal's details, e.g. the server's supported version. */
  data?: Record<string, unknown>;
}

/** `coupon_invalid` (order.create v6, ADR-077 d4): the store would not apply one of the order's coupons. */
export interface OrderCreateCouponInvalidData {
  /** The payload coupon's code, when the store can tell which one. */
  couponCode?: string;
  /** The store's own error code, e.g. WooCommerce's, for the log; never shown as the cashier's message. */
  storeCode?: string;
}
/**
 * `total_mismatch` as a refusal (order.create v6, ADR-077 R4): the store would accept the order but computes a
 * different total from the envelope, so it made no order. The store's own figures, as `figures_mismatch` names them.
 */
export interface OrderCreateTotalMismatchData {
  fields: Array<{ field: 'subtotalMinor' | 'taxMinor' | 'discountMinor' | 'totalMinor' | (string & {}); tillMinor: number; serverMinor: number }>;
}

/** Server result for a single command. */
export interface CommandResult {
  id: string;
  status: CommandStatus;
  serverRefs?: CommandServerRefs;
  warnings?: CommandWarning[];
  error?: CommandError;
  /** Only on `rejected`: the store looked this command id up, made no payment or refund for it, and never will (ADR-039, #3250). */
  released?: true;
  register?: RegisterCommandResult;
  refund?: OrderRefundResult;
  reopen?: OrderReopenResult;
}

/** A register command's server figures (registers c2b applies them). */
export interface RegisterCommandResult {
  /** The session's server state after this command. `expected` is absent when the server redacts it (blind). */
  session?: {
    id: string; status: 'open' | 'counting' | 'closed' | 'superseded'; expected?: Record<string, number>; salesCount?: number;
    /** Sent on a resume (register v2): the store session's opening time. */
    openedAt?: string;
    /** Sent on a resume (register v2): the store session's counted opening float. */
    openingFloatMinor?: number;
  };
  /** The open was this device's own live session (register v2); the store keeps fromSessionId as a permanent alias of session.id. */
  resumed?: { fromSessionId: string };
  /** The session this open took over (register v2). */
  superseded?: { sessionId: string; openedAt?: string; deviceId?: string; deviceName?: string };
  /** The register's counters: a floor for the till's own, never lowered, with two exceptions for perpetual refunds. The till raises refunds only from answers at the highest closure number among the store's answers, and sets them to the largest store figure at its newest applied closure once nothing of its own is unsent (@tallyui/pos settleStoreRefunds). A closure refused for its number resets the counters outright (@tallyui/pos renumberClosures). Without the two totals, the store's running totals are not known to be in the till's currency; the number still counts. */
  counters?: { lastClosureNumber: number; perpetualSalesTotalMinor?: number; perpetualRefundsTotalMinor?: number };
  /** `register.closure.submit` only. */
  closure?: { serverClosureId: string; number: number; expected?: Record<string, number>; variance?: Record<string, number> };
}

export interface RegisterSessionOpenPayload {
  sessionId: string; registerId: string; storeKey?: string; businessDay?: string; openedAt: string; openedBy?: string;
  expectedFloatMinor?: number; countedFloatMinor: number; openingVarianceMinor?: number;
  /** Register v2 only (ADR-078): the till's name on another till's take-over sheet, 1 to 64 characters after trim. */
  deviceName?: string;
  /** Register v2 only (ADR-078): the live session this open takes over, a compare-and-set. */
  supersedes?: string;
}
/** error.data for register_session_already_open. */
export interface RegisterSessionAlreadyOpenData {
  sessionId: string; registerId?: string; openedAt?: string; openedBy?: string;
  deviceId?: string; deviceName?: string; status?: 'open' | 'counting';
}
/** error.data for register_session_superseded. */
export interface RegisterSessionSupersededData {
  sessionId: string; supersededAt?: string; supersededBy?: string;
  deviceId?: string; deviceName?: string; newSessionId?: string;
}
/** error.data for register_approval_required (ADR-082 d6): variance is counted − tillExpected for each key of counted. */
export interface RegisterApprovalRequiredData {
  sessionId: string; thresholdMinor: number; variance: Record<string, number>;
}
/** error.data for register_approval_invalid (ADR-082 d6). */
export interface RegisterApprovalInvalidData {
  reason: 'unknown' | 'expired' | 'used' | 'session_mismatch' | 'variance_mismatch';
}
/** error.data for register_closure_number_invalid: the store's counters, which the till renumbers its unsent closures from (@tallyui/pos renumberClosures). Without the two totals, the store's running totals are not known to be in the till's currency; the number still counts. */
export interface RegisterClosureNumberInvalidData {
  counters: { lastClosureNumber: number; perpetualSalesTotalMinor?: number; perpetualRefundsTotalMinor?: number };
}
export interface RegisterSessionTransitionPayload {
  sessionId: string; status: 'open' | 'counting' | 'closed'; at: string;
  /** Closing only. */ counted?: Record<string, number>; closedBy?: string; approvedBy?: string;
}
export interface RegisterMovementRecordPayload {
  movementId: string; sessionId: string; type: 'paid_in' | 'paid_out' | 'no_sale'; amountMinor: number; reason: string;
  createdAt: string; createdBy?: string;
}
export interface RegisterMovementVoidPayload {
  movementId: string; sessionId: string; voids: string; createdAt: string; createdBy?: string;
}
export type RegisterHeldPayment = { clientPaymentId: string; method: string; amountMinor: number };
export type RegisterLatePayment = {
  clientOrderId: string; clientPaymentId: string; sessionId: string;
  state: 'captured' | 'failed'; amountMinor: number;
  saleCount?: 1 | -1;
  taxRates?: { ratePpm: number; code?: string; netMinor: number; taxMinor: number }[];
};
export interface RegisterClosureSubmitPayload {
  closureId: string; sessionId: string; registerId: string; number: number; businessDay?: string;
  openedAt: string; closedAt: string; closedBy?: string; approvedBy?: string;
  /** Register v3 only (ADR-082): the store's approval proof, opaque; never parsed, logged or stored in the Z. */ approval?: string;
  tillExpected: Record<string, number>; counted: Record<string, number>;
  periodSalesTotalMinor: number; periodRefundsTotalMinor: number;
  perpetualSalesTotalMinor: number; perpetualRefundsTotalMinor: number;
  unsyncedCount: number; unsyncedTotalMinor: number; softwareVersion: string;
  /** Register v4 only (contract 4, desk ruling 2026-12-04): The session's opening float as the till froze it in the closure (WCPOS v2 sends it as breakdowns.opening_float); absent for a closure without one. */
  openingFloat?: { countedMinor: number; expectedMinor?: number; varianceMinor?: number };
  /** Register v5 only (contract 5, #1218): the cashier's count note as countNoteOf cleans it (WCPOS v2 sends it as breakdowns.variance_note); absent when the closure has none. */
  countNote?: string;
  /** Register v7 only (contract 7, ADR-080 amendment 8). The till's refund ids (clientRefundId) counted by this closure, own and late. Absent means the till does not say. An empty array means it counted none. */
  refundIds?: string[];
  /** Register version 7 only. Payments this closure's tillExpected counts that are on no order the store holds. Absent means the till does not say. An empty array means none. */
  heldPayments?: RegisterHeldPayment[];
  /** Register version 8 only. Sales and payments this closure left out. Absent means the till does not say. */
  leftOut?: { orderIds: string[]; paymentIds: string[] };
  /** Register version 8 only. Card payments from earlier sessions listed by this closure. Absent means the till does not say. */
  latePayments?: RegisterLatePayment[];
  orderIds: string[]; movementIds: string[];
}

/** Order line with client identity and price in minor units. */
export interface OrderCreateLine {
  clientLineId: string;
  /** Required unless `custom` is set (version 5). */
  variantId?: string;
  /** Version 5 instruction: a non-catalogue line, without variantId; takes line and order discounts. */
  custom?: {
    /** Recorded title, 1–255 characters. */
    name: string;
    /** Recorded SKU, at most 64 characters when present. */
    sku?: string;
    /** Instruction, at most 64 characters; absent means the standard class. */
    taxClass?: string;
    /** Instruction: `none` means no tax on this line. */
    taxStatus: 'taxable' | 'none';
    /** Version 14 (ADR-099): informational, sets the store product's virtual flag; only `true` is sent. */
    virtual?: true;
    /** Version 14 (ADR-099): informational, sets the store product's downloadable flag; only `true` is sent. */
    downloadable?: true;
  };
  title?: string;
  /** Version 12 (ADR-092): a catalogue line's SKU as the cashier edited it, 1–100 characters; a custom line uses `custom.sku`. */
  sku?: string;
  /** Above 0. A whole number below version 16; from 16 it may be a fraction on the 10^-6 grid below 2^33 (ADR-091). */
  quantity: number;
  unitPriceMinor: number;
  /** Version 6 recorded figure: the product's regular (not sale) unit price, in the line's tax mode and integer minor units, when the till knew it. */
  regularUnitPriceMinor?: number;
  /** Version 6 recorded: the variant's attribute names and values (#495), each at most 255 characters. */
  attributes?: Record<string, string>;
  /** Version 6: the names in attributes the cashier picked for the variant's "Any" option groups (#495 c/d). */
  anyAttributes?: string[];
  /**
   * This line's own tax mode, when it differs from the order's `pricesIncludeTax`
   * (a price that carries its own flag, D2c). Absent means the order's flag, so
   * older clients and single-mode orders are unchanged.
   */
  taxInclusive?: boolean;
  /**
   * Version 2 (ADR-062): this line's total discount, its own line discounts plus its allocated share of
   * the order discount, in the line's own tax mode and integer minor units. The line is taxed on
   * `lineGrossMinor(unitPriceMinor, quantity) − discountMinor` (exact for whole numbers; a fractional quantity rounds once, half away from zero, ADR-091). Present only when above 0.
   * Version 4+ (#286): tax-exclusive (net) in every mode; an inclusive line's is `net(A) − net(A − D)`.
   */
  discountMinor?: number;
}

/** Version 6 (ADR-077): a coupon the till applied. Recorded figures, in integer minor units of the order's currency. */
export interface OrderCreateCoupon {
  /** The coupon code as the store knows it, 1–255 characters. */
  code: string;
  /** The store's id for the coupon, 1–64 characters. */
  couponId: string;
  /** The discount it gave, tax-exclusive, integer >= 0. */
  discountMinor: number;
  /** The tax on that discount, integer >= 0. */
  discountTaxMinor: number;
  /** Version 9 (#790): this coupon's share of each line it reduced; present on every coupon at 9, never below. */
  lines?: OrderCreateCouponLine[];
}

/** Version 9 (#790): one coupon's share of one line, in integer minor units; see docs/contract/order-create-v9.md. */
export interface OrderCreateCouponLine {
  /** A `payload.lines[].clientLineId`. */
  clientLineId: string;
  /** This coupon's discount on that line, tax-exclusive, integer >= 0. */
  discountMinor: number;
  /** The tax on it, integer >= 0. */
  discountTaxMinor: number;
}

/** Version 5: a fee, never discounted (ADR-075). */
export interface OrderCreateFee {
  /** Identity: UUID, stable for the order's life, at most 36 characters. */
  clientFeeId: string;
  /** Recorded fee title, 1–255 characters. */
  name: string;
  /** Instruction: integer >= 0, gross when its own mode (`amountIncludesTax`, else `pricesIncludeTax`) includes tax, net otherwise; never discounted. */
  amountMinor: number;
  /** Instruction (vendurepos 2.10b): `amountMinor`'s own mode, gross when true and net when false. Absent means `pricesIncludeTax`'s. Sent only to a store whose connector declares `chargeTaxMode`, and only when it differs from `pricesIncludeTax`. */
  amountIncludesTax?: boolean;
  /** Instruction: `none` means no tax on this fee. */
  taxStatus: 'taxable' | 'none';
  /** Instruction, at most 64 characters; absent means the standard class. */
  taxClass?: string;
  /** Informational till tax, integer >= 0; a server difference is total_mismatch, not a refusal. */
  taxMinor: number;
}

/** Version 5: the same instructions and recorded/informational fields as a fee, never discounted. */
export interface OrderCreateShipping extends Omit<OrderCreateFee, 'clientFeeId'> {
  /** Identity: UUID, stable for the order's life, at most 36 characters. */
  clientShippingId: string;
  /** Recorded shipping method id, at most 64 characters; absent means a POS-entered charge. */
  methodId?: string;
}

/** Supported order payment method. */
export type PaymentMethodKind = 'cash' | 'external';

/** Order payment with client identity and amounts in minor units. */
export interface OrderCreatePayment {
  clientPaymentId: string;
  method: PaymentMethodKind;
  amountMinor: number;
  tenderedMinor?: number;
  changeMinor?: number;
  reference?: string;
  /** Version 10: the payment method's own id on the platform (a Woo gateway id, a Medusa provider id, a Vendure PaymentMethod code), 1–64 characters, no NUL. Informational: `method` still decides cash; core refuses no value by meaning. */
  methodId?: string;
  /** Version 17, and every version at a server that declares `paymentSession`: the register session that took this payment, when it is not the order's own. */
  sessionId?: string;
  /** This payment belongs to no register session, although the order names one; never beside `sessionId`. Marked only for a store that declares `paymentWithoutSession`, and sent at every order.create version; a server that does not declare it refuses the command (`precheckCommand`). */
  noSession?: true;
}

/** Version 3 (ADR-065): the receipt's display figures, integer minor units of `currency` at `exponent`. */
export interface OrderCreateDisplay {
  currency: string;
  exponent: number;
  taxInclusive: boolean;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  orderDiscountMinor: number;
  lines: Array<{
    clientLineId: string;
    amountMinor: number;
    discounts: Array<{ discountId: string; label?: string; amountMinor: number }>;
  }>;
  /** Version 5 recorded figures: one row per payload fee, in the display tax mode. */
  fees?: Array<{
    /** Identity: the payload fee's clientFeeId. */
    clientFeeId: string;
    /** Recorded integer minor units, equal to the payload fee amount. */
    amountMinor: number;
  }>;
  /** Version 5 recorded figures: one row per payload shipping charge, in the display tax mode. */
  shipping?: Array<{
    /** Identity: the payload shipping charge's clientShippingId. */
    clientShippingId: string;
    /** Recorded integer minor units, equal to the payload shipping amount. */
    amountMinor: number;
  }>;
  /** Version 6 recorded figures: one row per payload coupon, its discount in the display tax mode. */
  coupons?: Array<{ code: string; amountMinor: number }>;
}

/** Version 3 (ADR-065): one tax rate's net, tax and gross, as the receipt's tax summary splits them. */
export interface OrderCreateTaxRate {
  ratePpm: number;
  code?: string;
  netMinor: number;
  taxMinor: number;
  grossMinor: number;
}

/** Client order data submitted by an order.create command. */
export interface OrderCreatePayload {
  clientOrderId: string;
  createdAt: string;
  currency: string;
  pricesIncludeTax: boolean;
  lines: OrderCreateLine[];
  /** Version 5 instructions: fees in the order's tax mode; omitted when none. */
  fees?: OrderCreateFee[];
  /** Version 5 instructions: shipping in the order's tax mode; omitted when none. */
  shipping?: OrderCreateShipping[];
  /** Version 6 (ADR-077): the coupons the till applied, in the order it applied them; omitted when none.
   * The store re-applies them by `code` and refuses the order with `coupon_invalid` if one no longer applies. */
  coupons?: OrderCreateCoupon[];
  /** Version 6: net of the coupons' `discountMinor`, as `taxMinor` is of their `discountTaxMinor`; coupons are not part of `discountMinor`. */
  subtotalMinor: number;
  /**
   * Version 2 (ADR-062): the order's total discount, equal to Σ `lines[].discountMinor`. Present only when above 0.
   * Version 4+ (#286) means every `discountMinor`, this and each line's, is tax-exclusive, so the sum still holds.
   * Version 6: coupons are not included; their amounts are in `coupons[].discountMinor`.
   */
  discountMinor?: number;
  taxMinor: number;
  totalMinor: number;
  payments: OrderCreatePayment[];
  /** ADR-094: each cash leg's signed rounding, in minor units, already summed into `totalMinor`; sent at the order's content version, only for an order that has one, and only to a store whose connector declares `cashRounding` (a server without it refuses the field). */
  cashRoundings?: Array<{ paymentId: string; minor: number }>;
  /** Instruction (tax exempt per sale): the store charges no tax on any line, fee or shipping. Sent at the order's content version, only for an exempt order, and only to a store whose connector declares `taxExempt` (ADR-094's capability pattern, no new version). Every tax figure on such a payload is 0. Never sent on order.update. */
  taxExempt?: true;
  /** Version 13: sent only on a tax-exempt order to a store whose connector declares `taxExemptReason`, never on order.update, a receipt or a display. */
  taxExemptReason?: OrderCreateTaxExemptReason;
  /** Version 3+; both or neither. */
  display?: OrderCreateDisplay;
  /** Version 3+; both or neither. */
  taxByRate?: OrderCreateTaxRate[];
  customer?: {
    email?: string;
    /** Version 3+: the platform's id for the customer picked at the till, a soft reference of at most 64 characters. Absent for a guest sale, or when no customer was picked. */
    customerId?: string;
    /** Version 8 (#722): the customer's billing address, sent at 8+ with `taxAddress` and at 11 without it. */
    billing?: OrderAddress;
    /** Version 8 (#722): the customer's shipping address, sent at 8+ with `taxAddress` and at 11 without it. */
    shipping?: OrderAddress;
    /** Version 12 (ADR-092): the customer's tax ids on this sale, at most ORDER_TAX_IDS_MAX (10). */
    taxIds?: OrderCreateTaxId[];
  } | null;
  /** Version 8 (#722): the customer address the till taxed the sale on; always present at 8; optional at 9, and that address has a
   *  non-empty `country`. Absent: the store's base address. */
  taxAddress?: 'billing' | 'shipping';
  registerId?: string;
  cashierRef?: string;
  /** order.create version 15: the store-issued cashier check id the till echoes, opaque, 1 to 255 characters; independent of cashierRef. */
  cashierCheckId?: string;
  locationId?: string;
  /** Version 3+: the register session the sale was taken for, stamped or late (ADR-032). A late sale names the session that refused its stamp; the server tells the two apart by the session's closure `orderIds`. Absent when the sale had no session. */
  sessionId?: string;
  /** Version 7 (ADR-083): the sale's note, 1 to ORDER_NOTE_MAX UTF-16 units; omitted when the sale has none. */
  note?: string;
  /** Version 12 (ADR-092): the order's custom fields, at most ORDER_META_MAX (50), keys unique; omitted when none. */
  meta?: OrderCreateMeta[];
}

/** A customer tax id on order.create 12 (ADR-092): `type` 1–32 UTF-16 units (the connector's scheme id), `value` 1–64,
 *  `country` an ISO 3166-1 alpha-2 code. */
export interface OrderCreateTaxId { type: string; value: string; country?: string }

/** A staff-only reason on a tax-exempt order.create 13: `text` 1–ORDER_TAX_EXEMPT_REASON_MAX UTF-16 units, `certificateId` 1–ORDER_TAX_EXEMPT_CERTIFICATE_MAX, both trimmed; never on a receipt, a display or in an error (docs/contract/order-create-v13.md). */
export type OrderCreateTaxExemptReason = { text: string; certificateId?: string };

/** An order custom field on order.create 12 (ADR-092): `key` 1–255 UTF-16 units, not starting with `_`; `value` 0–ORDER_NOTE_MAX. */
export interface OrderCreateMeta { key: string; value: string }

/** A customer's address on order.create v8 (#722): each field a string of at most 255 UTF-16 units; no email, which
 *  `customer.email` carries. */
export interface OrderAddress {
  firstName?: string;
  lastName?: string;
  company?: string;
  address1?: string;
  address2?: string;
  city?: string;
  state?: string;
  postcode?: string;
  country?: string;
  phone?: string;
}

/** Batch of commands submitted to the server. */
export interface CommandBatchRequest<E extends AnyCommandEnvelope = CommandEnvelope> {
  commands: E[];
}

/** Results returned by the server for a command batch. */
export interface CommandBatchResponse {
  results: CommandResult[];
}

/** The `413` body for a batch over the limit (ADR-038; Front desk ruling 18). */
export type BatchTooLargeBody = { code: 'batch_too_large'; maxCommands: number; message: string };

export interface RegisterErrorDataMap {
  register_session_already_open: RegisterSessionAlreadyOpenData;
  register_session_superseded: RegisterSessionSupersededData;
  register_closure_number_invalid: RegisterClosureNumberInvalidData;
  register_approval_required: RegisterApprovalRequiredData;
  register_approval_invalid: RegisterApprovalInvalidData;
}
/** Amendment 2 R7: the typed error.data of each command's refusals, by command type and code. It applies to a `rejected` result and to a `duplicate` that replays one. A code absent here carries no typed data. Every `…Data` interface in this file is listed here (command-error-data-map.test.ts). */
export interface CommandErrorDataMap {
  'order.create': { coupon_invalid: OrderCreateCouponInvalidData; total_mismatch: OrderCreateTotalMismatchData };
  'order.update': { coupon_invalid: OrderCreateCouponInvalidData; total_mismatch: OrderCreateTotalMismatchData;
    payment_in_motion: OrderReopenPaymentInMotionData; reopen_required: OrderUpdateReopenRequiredData };
  'order.refund': { quantity_exceeds: OrderRefundQuantityExceedsData; amount_mismatch: OrderRefundAmountMismatchData;
    order_state: OrderRefundOrderStateData; no_open_session: OrderRefundNoOpenSessionData };
  'order.reopen': { payment_in_motion: OrderReopenPaymentInMotionData; order_state: OrderReopenOrderStateData };
  'register.session.open': RegisterErrorDataMap;
  'register.session.transition': RegisterErrorDataMap;
  'register.movement.record': RegisterErrorDataMap;
  'register.movement.void': RegisterErrorDataMap;
  'register.closure.submit': RegisterErrorDataMap;
}
