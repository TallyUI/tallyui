import type { OrderRefundLine, OrderRefundPayload } from '@tallyui/core';
import type { PosRefundTax } from './refund-tax';

/** The cashier's refund selection on RefundForm, which a caller prices through the store (#2736). */
export interface RefundSelection {
  /** refundSelectionKey of the other fields. */
  selectionKey: string;
  lines: OrderRefundLine[];
  shippingMinor: number;
  adjustmentMinor: number;
  /** The cash rounding this refund carries: the order's on the refund that empties every line, else 0. */
  cashRoundingMinor: number;
  destination: OrderRefundPayload['destination'];
}

/** One line of the store's refund quote. stockOnly: the units go back to stock with no money (their figures are 0). */
export interface RefundQuoteLine {
  orderLineId: string;
  quantity: number;
  netMinor: number;
  taxMinor: number;
  stockOnly: boolean;
  /** The store already refunded money for this item ('line') or the order has less left than its items cost ('order'). */
  loweredBy?: 'line' | 'order';
  /** With loweredBy 'line', the amount already refunded for this item, including tax. */
  refundedMinor?: number;
}

/** The store's figure for one RefundSelection, matched by selectionKey (#2736). */
export interface RefundQuote {
  selectionKey: string;
  status: 'loading' | 'ready' | 'refused' | 'failed';
  lines?: RefundQuoteLine[];
  /** With status ready: what the refund charges, shipping, adjustment and cash rounding included. */
  totalMinor?: number;
  /** With status ready: the money earlier refunds gave back without saying for what. */
  unnamedRefundedMinor?: number;
  /** With status ready: money taken off the order, such as a deposit, that this refund leaves unsettled. */
  unsettledDeductionMinor?: number;
  /** With status ready: the store's tax by rate (ADR-097), sent as the refund's extra.tax. */
  tax?: PosRefundTax;
  /** With status refused: the store's sentence. */
  message?: string;
}

/** A stable key for a selection: the same lines in any order give the same key; any change to a line's quantity or restock, shipping, adjustment, cash rounding or destination gives another. */
export function refundSelectionKey(selection: Omit<RefundSelection, 'selectionKey'>): string {
  const lines = [...selection.lines]
    .sort((a, b) => (a.orderLineId < b.orderLineId ? -1 : a.orderLineId > b.orderLineId ? 1 : 0))
    .map(({ orderLineId, quantity, restock }) => [orderLineId, quantity, restock]);
  return JSON.stringify([lines, selection.shippingMinor, selection.adjustmentMinor, selection.cashRoundingMinor, selection.destination]);
}
