import type { PaymentMethodDescriptor } from '@tallyui/core';
import type { PayBackKind } from '../pos-order';
import type { PosRefund } from '../refund/pos-refund';

/** WCPOS receipt data schema version these blocks follow (wiki: fiscal groundwork, receipt identity and QR §2). */
export const RECEIPT_SCHEMA_VERSION = '1.4.0';

/** v2's till-side first line on a receipt the store has not confirmed yet (wiki receipt-screen/printing, monorepo#2870). */
export const AWAITING_STORE_LINE = 'Awaiting store · not yet confirmed';

/** The `software.name` a document carries when the host names none; a WooCommerce host passes 'WCPOS' (desk ruling 2026-12-02). */
export const DEFAULT_SOFTWARE_NAME = 'TallyUI';

/** 1.4 `software`: which software produced the receipt. */
export interface ReceiptSoftware { name: string; plugin_version: string; app_version: string; app_build: string; platform: string }
/** 1.4 `register`: `{ id: '', name: '' }` when there is none. */
export interface ReceiptRegister { id: string; name: string }
/** 1.4 `fiscal` identity fields a till can know. Sale time, zone and counter come with the per-register sale counter (#475). */
export interface ReceiptFiscal {
  document_type: 'sale' | 'refund' | 'void' | 'cancellation' | 'closure' | 'x_report';
  is_reprint: boolean;
  reprint_count: number;
  qr_payload: string;
}

export interface ReceiptLineItem {
  name: string;
  /** The variant's chosen options, name to value (#495); absent when none. */
  attributes?: Record<string, string>;
  sku: string;
  quantity: number;
  unitPriceMinor: number;
  /** Regular unit price and saving for the whole line, only when known and positive. */
  savings?: { regularUnitPriceMinor: number; savedMinor: number };
  /** After every discount, including the line's order share, in the order's mode. Not the figure to print above the subtotal: use displayAmountMinor. */
  lineTotalMinor: number;
  discountMinor?: number;     // this line's discounts, already taken off lineTotalMinor; absent when 0
  displayAmountMinor: number; // before any discount, in the display mode; Σ = totals.subtotalMinor (ADR-063)
  displayDiscounts: { label: string; amountMinor: number }[]; // this line's own discounts, in the display mode
}

export interface ReceiptData {
  schemaVersion: string;
  software: ReceiptSoftware;
  register: ReceiptRegister;
  fiscal: ReceiptFiscal;
  header: {
    storeName: string;
    storeAddress?: string;
    orderNumber: string;
    date: string;
    cashier?: string;
    /** Present only when `ReceiptConfig.cashierKind` is 'till' (absent for 'staff' and when unset). */
    cashierKind?: 'till';
    customer?: string;
    /** The sale's customer Tax IDs, one per line under the customer; present only when the order holds at least one.
     *  `label` is resolved: the ID's own non-blank label, else the built-in label for its type, else 'Tax ID'. */
    customerTaxIds?: Array<{ type: string; value: string; country?: string; label: string }>;
    register?: string;
  };
  lineItems: ReceiptLineItem[];
  fees: Array<{ name: string; amountMinor: number }>;
  shipping: Array<{ name: string; amountMinor: number }>;
  /** ADR-094: the sum of the order's cash roundings, signed; present only when non-zero. Counted in totals.totalMinor. */
  rounding?: { name: string; amountMinor: number };
  discounts: { label: string; amountMinor: number }[];
  orderDiscountMinor: number;   // the order discounts as one row, in the display mode; + Σ displayDiscounts = totals.discountMinor
  totals: {
    /** Present only on a tax-exempt order whose tax total is 0 (TallyUI tax exempt slice 4b); readers show one "Tax exempt" row in place of taxLines. */
    taxExempt?: true;
    taxInclusive: boolean;      // from order.display: tax is added (false) or included (true)
    subtotalMinor: number;      // order.display.subtotalMinor: before discounts, in the display mode
    discountMinor: number;      // order.display.discountMinor: every discount, in the display mode (>= 0)
    taxLines: { label: string; code?: string; ratePpm: number; amountMinor: number }[];
    taxMinor: number;           // order.display.taxMinor
    totalMinor: number;         // order.display.totalMinor
    /** Discounts plus sale-price savings, only when known for every positive quantity and above zero. */
    totalSavedMinor?: number;
  };
  payments: { method: string; amountMinor: number; changeMinor?: number; reference?: string;
    /** Cash applied, handed over and returned as change on a sale without pay-back. */
    tender?: { paidMinor: number; tenderedMinor: number; changeMinor: number };
    /** The method's name (`PaymentMethodDescriptor.title`, trimmed) from `ReceiptConfig.paymentMethods`, matched by descriptor id === (methodId ?? method); set only for a method other than 'cash' and 'external', only when non-empty. */
    methodTitle?: string }[];
  /** Owed parts, information only. Never part of paidBack, refundDueMinor or changeDueMinor. */
  refundsOwed?: { method: string; amountMinor: number; methodTitle?: string }[];
  /** Provider confirmation outstanding, information only. Never part of paidBack, refundDueMinor or changeDueMinor. */
  refundsUnconfirmedMinor?: number;
  changeDueMinor: number;
  /** What the store owes back on a reopened sale (ADR-090); present only when above 0. Never part of changeDueMinor. */
  refundDueMinor?: number;
  /** uvp: what a reopened unknown_variant sale paid back, one entry per cut leg in stored order; present only when non-empty. `cash_returned` left the drawer; `terminal_refund_owed` is still owed on the terminal and is also `refundDueMinor`. */
  paidBack?: { method: string; amountMinor: number; kind: PayBackKind;
    /** The leg's payment method name (`PaymentMethodDescriptor.title`) from `ReceiptConfig.paymentMethods`, else, for a method not among them, its `methodId ?? method`; only on `terminal_refund_owed` entries, only when non-empty. */
    methodTitle?: string }[];
  footer: {
    note?: string;
    /** ADR-083 condition 2: set only on a reprint of a till order whose note was not sent to the store. */
    noteNotSent?: true;
    barcode?: string;
  };
  currency: string;
  /** Set only when `ReceiptConfig.awaitingStore` is true: the store has not confirmed this sale yet, so every print path leads with `AWAITING_STORE_LINE`. */
  awaitingStore?: true;
}

export interface ReceiptConfig {
  storeName: string;
  /** The app's word that the store has not confirmed this sale yet (an offline tender still to send). True puts `awaitingStore` on the receipt. */
  awaitingStore?: boolean;
  storeAddress?: string;
  cashier?: string;
  /** What `cashier` names: a staff member (the default, also when absent) or the till itself on a till (API-key) session, where receipts label the row `Till`. */
  cashierKind?: 'staff' | 'till';
  register?: string;
  registerName?: string;
  software?: Partial<ReceiptSoftware>;
  fiscal?: Partial<ReceiptFiscal>;
  taxLabels?: Record<number, string>;
  /** The store's order code (e.g. `CommandServerRefs.displayId`) when the host knows it at print time; the receipt's Order row prints it in place of the local id. Optional. */
  orderNumber?: string;
  /** uvp: the till's payment methods, to name the method a refund is owed to (`paidBack[].methodTitle`). Optional; without it the receipt says "this payment method". */
  paymentMethods?: readonly PaymentMethodDescriptor[];
  /** The till's refund records, used only for reprints by store order id. */
  refunds?: readonly PosRefund[];
}
