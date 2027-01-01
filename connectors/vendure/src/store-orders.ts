import { assertOrderFiltersSupported, minorUnitDigits, type OrderFilterField, type StoreOrder, type StoreOrderLine, type SyncContext, type TallyConnector } from '@tallyui/core';
import { getVendureOrder, listVendureOrderDetails, type VendureOrder, type VendureOrderSummary } from './orders';
import { toOrderAddress } from './order-address';
import { DEFAULT_VENDURE_MONEY_PRECISION, vendureIsoMinor } from './money-precision';
import { VendureRegisterPrecisionError } from './register-wire';

const nonEmpty = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : undefined);
const refundDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? { refundedAt: new Date(value).toISOString() } : {};
// Payments that took no money.
const UNPAID_PAYMENT_STATES = ['Declined', 'Error', 'Cancelled'];

function snapshotTaxExempt(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      && Object.getOwnPropertyDescriptor(parsed, 'taxExempt')?.value === true;
  } catch {
    return false;
  }
}

/** Maps a Vendure Admin API order (getVendureOrder's fields) to a `StoreOrder` (ADR-081). */
export function toVendureStoreOrder(order: VendureOrder, pricesIncludeTax: boolean, moneyPrecision = DEFAULT_VENDURE_MONEY_PRECISION): StoreOrder {
  const rescale = (amount: number) => vendureIsoMinor(amount, moneyPrecision, order.currencyCode);
  if (typeof order.orderPlacedAt !== 'string' || Number.isNaN(new Date(order.orderPlacedAt).getTime())) {
    throw new Error('Vendure sent an unexpected order response');
  }
  const clientOrderId = nonEmpty(order.customFields?.tallyClientOrderId);
  const name = order.customer ? `${order.customer.firstName} ${order.customer.lastName}`.trim() : '';
  const email = nonEmpty(order.customer?.emailAddress);
  const billingAddress = toOrderAddress(order.billingAddress);
  const shippingAddress = toOrderAddress(order.shippingAddress);
  return {
    id: order.id,
    reference: order.code,
    ...(clientOrderId ? { clientOrderId } : {}),
    status: order.state,
    placedAt: new Date(order.orderPlacedAt).toISOString(),
    currency: order.currencyCode,
    // The channel's setting: Vendure's order carries none.
    pricesIncludeTax,
    ...(snapshotTaxExempt(order.customFields?.tallySnapshot) ? { taxExempt: true as const } : {}),
    customer: order.customer === null ? null : {
      id: order.customer.id, ...(name ? { name } : {}), ...(email ? { email } : {}),
    },
    ...(Object.keys(billingAddress).length ? { billingAddress } : {}),
    ...(Object.keys(shippingAddress).length ? { shippingAddress } : {}),
    // Each tax is the rounded gross less the rounded net, so totalMinor + taxMinor is the gross rounded once (core StoreOrderCharge contract).
    lines: order.lines.map((line): StoreOrderLine => {
      const clientLineId = nonEmpty(line.customFields?.tallyClientLineId);
      const sku = nonEmpty(line.customFields?.tallyCustomSku) ?? nonEmpty(line.productVariant.sku);
      return {
        id: line.id,
        ...(clientLineId ? { clientLineId } : {}),
        // The order query selects no product id; variantId names the sellable.
        variantId: line.productVariant.id,
        name: nonEmpty(line.customFields?.tallyCustomName) ?? line.productVariant.name,
        ...(sku ? { sku } : {}),
        quantity: line.quantity,
        subtotalMinor: rescale(line.linePrice),
        subtotalTaxMinor: rescale(line.linePriceWithTax) - rescale(line.linePrice),
        totalMinor: rescale(line.proratedLinePrice),
        taxMinor: rescale(line.proratedLinePriceWithTax) - rescale(line.proratedLinePrice),
      };
    }),
    fees: order.surcharges.map((s) => ({ name: s.description, totalMinor: rescale(s.price), taxMinor: rescale(s.priceWithTax) - rescale(s.price) })),
    shipping: order.shippingLines.map((l) => ({
      name: l.shippingMethod.name, totalMinor: rescale(l.discountedPrice), taxMinor: rescale(l.discountedPriceWithTax) - rescale(l.discountedPrice),
    })),
    // Vendure's couponCodes carry no amount and its discounts name no coupon, so no coupon line can be built; the discount is in the line totals and discountMinor.
    coupons: [],
    taxLines: order.taxSummary.map((t) => ({ label: t.description, ratePpm: Math.round(t.taxRate * 10000), amountMinor: rescale(t.taxTotal) })),
    // Vendure records a discount as a negative amount.
    discountMinor: rescale(order.discounts.reduce((sum, d) => sum - d.amount, 0)),
    discountTaxMinor: rescale(order.discounts.reduce((sum, d) => sum - d.amountWithTax, 0))
      - rescale(order.discounts.reduce((sum, d) => sum - d.amount, 0)),
    taxMinor: rescale(order.totalWithTax) - rescale(order.total),
    totalMinor: rescale(order.totalWithTax),
    // No title or kind: a Vendure payment names only its method code.
    payments: (order.payments ?? []).filter((p) => !UNPAID_PAYMENT_STATES.includes(p.state)).map((p) => ({ method: p.method, amountMinor: rescale(p.amount) })),
    refunds: (order.payments ?? []).flatMap((p) => p.refunds).filter((r) => r.state !== 'Failed').map((r) => {
      const reason = nonEmpty(r.reason);
      return { id: r.id, amountMinor: rescale(r.total), ...(reason ? { reason } : {}), ...refundDate(r.createdAt) };
    }),
  };
}

/**
 * Converts every money field of an Admin API order (summary or detail) from store units to ISO minor units.
 * Each field is rounded on its own as in `toVendureStoreOrder`, so figures match its StoreOrder but parts may not add up exactly to totals.
 * A line's `tallyUnitPrice` is in store units and is converted too. Returns the input itself when no conversion applies.
 * Throws VendureRegisterPrecisionError for a precision it cannot use or a figure it cannot convert. Pass each order through once.
 */
export function vendureOrderToIso<T extends VendureOrderSummary | VendureOrder>(order: T, moneyPrecision: number): T {
  if (!Number.isInteger(moneyPrecision) || moneyPrecision < 0 || moneyPrecision > 8) {
    throw new VendureRegisterPrecisionError('moneyPrecision', "This store's money precision cannot be read, so its order cannot be shown");
  }
  const { currencyCode } = order;
  if (!currencyCode || currencyCode === 'XXX' || minorUnitDigits(currencyCode) === moneyPrecision) return order;

  const rescale = (value: number, path: string) => {
    try {
      return vendureIsoMinor(value, moneyPrecision, currencyCode);
    } catch (error) {
      if (error instanceof RangeError) throw new VendureRegisterPrecisionError(path, `${path} is too large to show in ${currencyCode}`);
      throw error;
    }
  };
  const fields = <Key extends string>(row: Record<Key, number>, prefix: string, ...keys: Key[]) => {
    const converted: Partial<Record<Key, number>> = {};
    for (const key of keys) if (key in row) converted[key] = rescale(row[key], prefix + key);
    return converted;
  };
  const summary = { ...order, ...fields(order, '', 'total', 'totalWithTax') };
  const detail: VendureOrderSummary | VendureOrder = order;
  if (!('lines' in detail)) return summary;
  const discounts = (rows: VendureOrder['discounts'], prefix: string) => rows.map((row, index) => ({
    ...row, ...fields(row, `${prefix}.${index}.`, 'amount', 'amountWithTax'),
  }));
  return {
    ...summary, ...fields(detail, '', 'subTotal', 'subTotalWithTax', 'shipping', 'shippingWithTax'),
    lines: detail.lines.map((line, index) => {
      const prefix = `lines.${index}.`;
      return {
        ...line, ...fields(line, prefix, 'proratedUnitPrice', 'proratedUnitPriceWithTax', 'proratedLinePrice', 'proratedLinePriceWithTax',
          'unitPrice', 'unitPriceWithTax', 'linePrice', 'linePriceWithTax', 'discountedLinePrice', 'discountedLinePriceWithTax'),
        discounts: discounts(line.discounts, `${prefix}discounts`),
        ...(typeof line.customFields?.tallyUnitPrice === 'number' && { customFields: {
          ...line.customFields, tallyUnitPrice: rescale(line.customFields.tallyUnitPrice, `${prefix}customFields.tallyUnitPrice`),
        } }),
      };
    }),
    shippingLines: detail.shippingLines.map((row, index) => ({
      ...row, ...fields(row, `shippingLines.${index}.`, 'price', 'priceWithTax', 'discountedPrice', 'discountedPriceWithTax'),
    })),
    surcharges: detail.surcharges.map((row, index) => ({ ...row, ...fields(row, `surcharges.${index}.`, 'price', 'priceWithTax') })),
    taxSummary: detail.taxSummary.map((row, index) => ({ ...row, ...fields(row, `taxSummary.${index}.`, 'taxBase', 'taxTotal') })),
    discounts: discounts(detail.discounts, 'discounts'),
    ...(detail.payments && { payments: detail.payments.map((payment, index) => ({
      ...payment, ...fields(payment, `payments.${index}.`, 'amount'),
      refunds: payment.refunds.map((refund, refundIndex) => ({
        ...refund, ...fields(refund, `payments.${index}.refunds.${refundIndex}.`, 'total', 'items', 'shipping', 'adjustment'),
      })),
    })) }),
    ...(detail.refundItemsLeft && { refundItemsLeft: detail.refundItemsLeft.map((row, index) => ({
      ...row, ...fields(row, `refundItemsLeft.${index}.`, 'lineTotalWithTax'),
    })) }),
  };
}

const wholeNumber = (value: number | undefined, fallback: number) => (value === undefined || !Number.isFinite(value) ? fallback : Math.trunc(value));

/** The filter fields `listOrders` honours on any Vendure server. */
export const VENDURE_ORDER_FILTERS: readonly OrderFilterField[] = ['status', 'customerId', 'dateRange'];

/** The filter fields `listOrders` honours: cashierId and registerId need the vendurepos plugin's custom fields (`tallyFields`). */
export function vendureOrderFilters(tallyFields?: boolean): readonly OrderFilterField[] {
  return tallyFields === false ? VENDURE_ORDER_FILTERS : ['status', 'customerId', 'cashierId', 'registerId', 'dateRange'];
}

/** Vendure order history (ADR-081), read-only through the Admin API; needs the ReadOrder permission. */
export function createVendureOrders(options: { pricesIncludeTax?: boolean; tallyFields?: boolean; moneyPrecision?: number } = {}): Required<Pick<TallyConnector, 'listOrders' | 'getOrders'>> {
  const tally = options.tallyFields === false ? { tallyFields: false } : {};
  const pricesIncludeTax = options.pricesIncludeTax === true;
  return {
    /**
     * Maps status to state, customerId to customer(id) { orders }, dateRange to orderPlacedAt,
     * and, with tallyFields, cashierId to tallyCashierRef and registerId to tallyRegisterId.
     * Vendure's order list has no paymentMethod filter and Vendure records neither storeId nor createdVia.
     * We omit modifiedAfter because a Vendure StoreOrder has no paidAt, so widening a report would only fetch more pages.
     * dateRange needs the Vendure server process (TZ=UTC) and its database session in UTC: orderPlacedAt is a timestamp without time zone, so on a server off UTC the window shifts by the offset and hours at one end are silently missed (#2987).
     */
    async listOrders(context: SyncContext, query = {}) {
      assertOrderFiltersSupported(query, vendureOrderFilters(options.tallyFields));
      if (query.status === '' || query.customerId === '' || query.cashierId === '' || query.registerId === '') {
        return { orders: [], hasMore: false, total: 0 };
      }
      const page = Math.max(1, wholeNumber(query.page, 1));
      const perPage = Math.max(1, Math.min(100, wholeNumber(query.perPage, 25)));
      const skip = (page - 1) * perPage;
      const search = query.search?.trim();
      const { after, before } = query.dateRange ?? {};
      const { items, totalItems } = await listVendureOrderDetails(context, {
        skip, take: perPage, ...(search ? { search } : {}), ...tally,
        ...(query.status ? { state: [query.status] } : {}),
        ...(query.customerId ? { customerId: query.customerId } : {}),
        ...(query.cashierId ? { tallyCashierRef: query.cashierId } : {}),
        ...(query.registerId ? { tallyRegisterId: query.registerId } : {}),
        ...(after || before ? { orderPlacedAt: {
          // Vendure's after is strict and orderPlacedAt holds whole milliseconds, so > after - 1 ms includes after.
          ...(after ? { after: new Date(Date.parse(after) - 1).toISOString() } : {}),
          ...(before ? { before: new Date(Date.parse(before)).toISOString() } : {}),
        } } : {}),
      });
      return { orders: items.map((o) => toVendureStoreOrder(o, pricesIncludeTax, options.moneyPrecision)), hasMore: skip + items.length < totalItems, total: totalItems };
    },

    async getOrders(context: SyncContext, ids: readonly string[], { onUnreadable } = {}) {
      const wanted = [...new Set(ids.filter((id) => id.length > 0))];
      const orders: StoreOrder[] = [];
      for (const id of wanted) {
        const order = await getVendureOrder(context, id, tally);
        if (order === null) continue;
        // Never placed: a cart, not order history.
        if (order.orderPlacedAt === null) continue;
        let mapped: StoreOrder;
        try {
          mapped = toVendureStoreOrder(order, pricesIncludeTax, options.moneyPrecision);
        } catch (error) {
          if (!onUnreadable) throw error;
          onUnreadable(id);
          continue;
        }
        orders.push(mapped);
      }
      return orders;
    },
  };
}
