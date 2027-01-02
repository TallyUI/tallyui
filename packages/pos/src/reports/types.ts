/** A store day, `yyyy-MM-dd` in the store's timezone. */
export type StoreDay = string;
/** Inclusive range of store days. */
export interface DayRange { from: StoreDay; to: StoreDay }

export interface ReportCategory { id: string; name: string }

export interface ReportLine {
  /** Grouping identity: variant, else product, else name. */
  key: string;
  name: string;
  quantity: number;
  /** After discounts, excluding tax. */
  netMinor: number;
  taxMinor: number;
  /** Cost of goods for the whole line (quantity × unit cost). Absent or null means the cost is missing, never 0. */
  costMinor?: number | null;
  /** The line's first category, when the caller joined one. */
  category?: ReportCategory;
  /** The line's first brand, when the caller joined one. */
  brand?: ReportCategory;
}

export interface ReportPayment { method: string; label?: string; amountMinor: number }

export interface ReportTax {
  ratePpm: number;
  code?: string;
  label: string;
  taxMinor: number;
  /** The net this rate taxed; null when the source does not carry it. */
  netMinor: number | null;
}

/** An order as the reports read it. Money in integer minor units. */
export interface ReportOrder {
  id: string;
  /**
   * The number the store shows (`StoreOrder.reference`, or a till order's `serverRefs.displayId`);
   * absent until the store has given one, when a reader falls back to the local form (`orderReference` in `@tallyui/components`).
   */
  reference?: string;
  /** ISO 8601 UTC instant the sale was made; for a till sale refused for its time and sent again, the time it was sent with (#3679). */
  at: string;
  /** Gross, including tax. */
  totalMinor: number;
  taxMinor: number;
  discountMinor: number;
  /** True when the order still owes money: its unpaid remainder is `unpaid`, not `unknown`. */
  needsPayment?: boolean;
  lines: ReportLine[];
  payments: ReportPayment[];
  /** A reopened sale's payments the store already held (its locked legs): not this till's takings, but they settle the total. */
  paidEarlierMinor?: number;
  taxes: ReportTax[];
  /** Refunds embedded on the order, undated (a store order's own list). Positive. */
  refunds: Array<{ id: string; amountMinor: number }>;
  /** Σ the order's cash roundings, signed (ADR-094); absent when none. A store-sourced order carries it only when its connector sets `StoreOrder.cashRoundingMinor` (#1527); a Woo order keeps its rounding as a plain fee, inside net (#1282). */
  roundingMinor?: number;
  /**
   * True when the order was rung in store: a till order always; a store order when the adapter's `inStore` says so
   * (default: WooCommerce's `createdVia` of `'woocommerce-pos'`, WCPOS v2 `cards/aggregate.ts:215`). Absent means online.
   */
  inStore?: boolean;
  /**
   * The cashier who rang the order, as an opaque id: a till order's `cashierRef`, a store order's `StoreOrder.cashierId`.
   * The host resolves names. Absent when the order records none (an online order, a till with no cashier ref).
   */
  cashierId?: string;
}

/**
 * A refund or correction, counted on the store day it was recorded. A row from `useStoreRefundsInRange` can hold any
 * amount or kind the store sent; `salesFigures` leaves one it cannot count out of every figure.
 */
export interface ReportRefund {
  id: string;
  orderId: string;
  /** The parent order's store number (`StoreOrder.reference`), set by `useStoreRefundsInRange` when it fetched the parent; absent otherwise. */
  orderReference?: string;
  /** ISO 8601 UTC instant the store recorded this row. */
  at: string;
  /**
   * A correction takes back a previously recorded refund that failed. The connector sets it explicitly, never
   * from the sign alone, and only for apps that understand it. Older apps count it as a second refund.
   */
  kind?: 'correction';
  /** Zero or more for a refund (kind absent), zero or less for a correction. Gross, tax included. */
  amountMinor: number;
  /** The store's reason for the refund, when it gave one. */
  reason?: string;
}

/** The caller's product directory: a line's unit cost, first category and first brand. */
export type LineJoin = (line: { productId?: string; variantId?: string }) =>
  { unitCostMinor?: number | null; category?: ReportCategory; brand?: ReportCategory } | undefined;
