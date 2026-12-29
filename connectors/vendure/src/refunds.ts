import { UNEXPECTED_REFUND_COUNT, type VendureOrder } from './orders';

/** Where the order carries the store's own count (`refundItemsLeft`), the figures are the store's instead of the ones named here. */
export interface VendureRefundableLine {
  orderLineId: string;
  quantity: number; // The line's current quantity.
  refundedQuantity: number; // Sum of its refund line quantities, excluding Failed refunds unless marked failed.
  cancelledQuantity: number; // max(0, orderPlacedQuantity - quantity).
  refundableQuantity: number; // max(0, quantity - refundedQuantity).
  /** @deprecated For display only; a refund's amount is vendureLineRefundWithTax. */
  unitRefundWithTax: number; // The line's proratedUnitPriceWithTax, for display. Never multiply it by a quantity: use vendureLineRefundWithTax.
  lineTotalWithTax: number; // The line's proratedLinePriceWithTax.
  discountQuantity?: number; // How many items the line's till discount was given on. Only with the store's count.
  uncertain?: true; // The store cannot count this line's dashboard refunds with certainty.
  refundAsAmount?: true; // The store's count can be one too few and the store cannot tell.
}

export interface VendureRefundable {
  lines: VendureRefundableLine[]; // In the order's line order, one per line.
  shippingWithTax: number; // max(0, order.shippingWithTax - refunded shipping), excluding all Failed refunds, even marked ones.
  moneyWithTax: number; // Sum over Settled payments of max(0, amount - refunded total), excluding all Failed refunds, even marked ones.
}

// vendurepos ADR 0010 decision 3: marking a refund failed frees its money but not its units.
function isMarkedFailed(refund: { state: string; metadata: unknown }): boolean {
  const { metadata } = refund;
  return refund.state === 'Failed' && typeof metadata === 'object' && metadata !== null
    && 'tallyFailedObservedAt' in metadata && typeof metadata.tallyFailedObservedAt === 'string'
    && metadata.tallyFailedObservedAt.length > 0;
}

/**
 * What the form may offer, from the order alone, or from the store's own count where the order carries it. Pending refunds count as refunded; marked-failed refunds count only in quantity.
 * The plugin is authoritative (`quantity_exceeds`, `amount_mismatch`).
 * Amounts are Vendure's minor units with tax.
 */
export function vendureRefundable(order: Pick<VendureOrder, 'lines' | 'shippingWithTax' | 'payments' | 'refundItemsLeft'>): VendureRefundable {
  const refundedQuantities = new Map<string, number>();
  let refundedShipping = 0;
  let moneyWithTax = 0;
  for (const payment of order.payments ?? []) {
    let refundedTotal = 0;
    for (const refund of payment.refunds ?? []) {
      if (refund.state === 'Failed' && !isMarkedFailed(refund)) continue;
      for (const line of refund.lines ?? []) {
        refundedQuantities.set(line.orderLineId, (refundedQuantities.get(line.orderLineId) ?? 0)
          + (Number.isFinite(line.quantity) ? line.quantity : 0));
      }
      if (refund.state === 'Failed') continue;
      refundedTotal += Number.isFinite(refund.total) ? refund.total : 0;
      refundedShipping += Number.isFinite(refund.shipping) ? refund.shipping : 0;
    }
    if (payment.state === 'Settled') {
      moneyWithTax += Math.max(0, (Number.isFinite(payment.amount) ? payment.amount : 0) - refundedTotal);
    }
  }
  return {
    lines: (order.lines ?? []).map(line => {
      const unitRefundWithTax = Number.isFinite(line.proratedUnitPriceWithTax) ? line.proratedUnitPriceWithTax : 0;
      if (order.refundItemsLeft) {
        const row = order.refundItemsLeft.find(item => item.orderLineId === line.id);
        if (!row) throw new Error(UNEXPECTED_REFUND_COUNT);
        return {
          orderLineId: line.id,
          quantity: row.quantity,
          refundedQuantity: row.quantity - row.quantityLeft,
          cancelledQuantity: row.cancelled,
          refundableQuantity: row.quantityLeft,
          unitRefundWithTax,
          lineTotalWithTax: row.lineTotalWithTax,
          discountQuantity: row.discountQuantity,
          ...(row.uncertain ? { uncertain: true as const } : {}),
          ...(row.refundAsAmount ? { refundAsAmount: true as const } : {}),
        };
      }
      const quantity = Number.isFinite(line.quantity) ? line.quantity : 0;
      const refundedQuantity = refundedQuantities.get(line.id) ?? 0;
      return {
        orderLineId: line.id,
        quantity,
        refundedQuantity,
        cancelledQuantity: Number.isFinite(line.orderPlacedQuantity) ? Math.max(0, line.orderPlacedQuantity - quantity) : 0,
        refundableQuantity: Math.max(0, quantity - refundedQuantity),
        unitRefundWithTax,
        lineTotalWithTax: Number.isFinite(line.proratedLinePriceWithTax) ? line.proratedLinePriceWithTax : 0,
      };
    }),
    shippingWithTax: Math.max(0, (Number.isFinite(order.shippingWithTax) ? order.shippingWithTax : 0) - refundedShipping),
    moneyWithTax,
  };
}

/**
 * A line's total less its part of the till's discount (`discountWithTax`, a negative amount): the total to give
 * `vendureLineRefundWithTax`. With the store's count, items cancelled in Vendure keep their part of the discount.
 * Not rounded, and in the store's own order of operations, so the till and the store get the same figure (`amount_mismatch`).
 * Throws a RangeError when the store says the discount was given on no items, also for a discount of 0.
 */
export function vendureDiscountedLineTotal(line: VendureRefundableLine, discountWithTax: number): number {
  if (line.discountQuantity === undefined) return line.lineTotalWithTax + discountWithTax;
  if (line.quantity === 0) return line.lineTotalWithTax;
  if (line.discountQuantity === 0) throw new RangeError(`Line ${line.orderLineId}: its discount was given on 0 items`);
  return line.lineTotalWithTax + (discountWithTax * line.quantity) / line.discountQuantity;
}

/**
 * The amount, with tax, of refunding `quantity` more units of a line: its cumulative share of the line total
 * (vendurepos ADR 0007, decision 4.9), the plugin's own rule for `amount_mismatch`. Refunding every refundable unit
 * returns what is left of `lineTotalWithTax`, and partial refunds add up to it.
 * `lineTotalWithTax` need not be a whole number (`vendureDiscountedLineTotal`): the shares are rounded here.
 */
export function vendureLineRefundWithTax(line: VendureRefundableLine, quantity: number): number {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > line.refundableQuantity) {
    throw new RangeError(`Line ${line.orderLineId}: quantity ${quantity} must be a whole number from 1 to refundable quantity ${line.refundableQuantity}`);
  }
  const N = line.quantity;
  const T = line.lineTotalWithTax;
  const r = line.refundedQuantity;
  return Math.round(((r + quantity) * T) / N) - Math.round((r * T) / N);
}
