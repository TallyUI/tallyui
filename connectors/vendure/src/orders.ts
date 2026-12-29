import type { SyncContext } from '@tallyui/core';
import { ADDR, type RawAddress } from './order-address';
import { gql } from './replication/products';

export interface VendureOrderListOptions {
  /** Offset, default 0; negative or fractional values are truncated and floored to 0. */
  skip?: number;
  /** Page size, default 25, clamped to 1..100. */
  take?: number;
  /** Vendure's DateOperators on orderPlacedAt; only these three keys are sent. */
  orderPlacedAt?: { after?: string; before?: string; between?: { start: string; end: string } };
  /** Order states, sent as `state: { in }` when non-empty. */
  state?: string[];
  /** The plugin's register id custom field, sent as `tallyRegisterId: { eq }` when non-empty. */
  tallyRegisterId?: string;
  /** The plugin's cashier custom field, sent as `tallyCashierRef: { eq }` when non-empty. */
  tallyCashierRef?: string;
  /** Lists through `customer(id) { orders }` when non-empty. */
  customerId?: string;
  /** Trimmed, non-empty search matches order code or customer last name with `contains`. With customerId it matches only order code. */
  search?: string;
  /** Select the vendurepos plugin's custom fields; default true. False for a server without the plugin. */
  tallyFields?: boolean;
}

export interface VendureOrderList<T> { items: T[]; totalItems: number }

export interface VendureOrderSummary {
  id: string;
  code: string;
  state: string;
  orderPlacedAt: string | null;
  updatedAt: string;
  currencyCode: string;
  totalQuantity: number;
  total: number;
  totalWithTax: number;
  customer: { id: string; firstName: string; lastName: string; emailAddress: string } | null;
  customFields?: {
    tallyClientOrderId: string | null;
    tallySaleAt: string | null;
    tallyRegisterId: string | null;
    tallySessionId: string | null;
    tallyCashierRef: string | null;
    tallyRejected: boolean | null;
    tallyRejectedClientOrderId: string | null;
  };
}

/** The store's own count of what is left to refund on one line of a till order (vendurepos `tallyRefundItemsLeft`). */
export interface VendureRefundItemsLeft {
  orderLineId: string;
  /** How many of this line `order.refund` still accepts. */
  quantityLeft: number;
  /** The dashboard refunds of this line cannot be counted with certainty. */
  uncertain: boolean;
  /** Use in place of the order line's `quantity`. */
  quantity: number;
  /** For `quantity` items, before the till's discount; use in place of the order line's `proratedLinePriceWithTax`. */
  lineTotalWithTax: number;
  /** Cancelled in Vendure without a refund; the till cannot refund these. */
  cancelled: number;
  /** How many items the line's till discount was given on. */
  discountQuantity: number;
  /** The count can be one too few and the store cannot tell. */
  refundAsAmount: boolean;
}

export interface VendureOrder extends VendureOrderSummary {
  active: boolean;
  billingAddress?: RawAddress;
  shippingAddress?: RawAddress;
  lines: {
    id: string;
    quantity: number;
    orderPlacedQuantity: number;
    proratedUnitPrice: number;
    /** Vendure's per-unit refund value, rounded per unit: for display, never multiplied by a quantity for `order.refund`'s `totalMinor` (ADR-080 amendment 2). */
    proratedUnitPriceWithTax: number;
    /** The line's total without tax after order-level discounts. */
    proratedLinePrice: number;
    /** The line's total with tax after order-level discounts; a refund's line amount is its share of this (vendurepos ADR 0007, decision 4.9). */
    proratedLinePriceWithTax: number;
    taxRate: number;
    productVariant: { id: string; name: string; sku: string };
    unitPrice: number;
    unitPriceWithTax: number;
    linePrice: number;
    linePriceWithTax: number;
    discountedLinePrice: number;
    discountedLinePriceWithTax: number;
    discounts: { description: string; amount: number; amountWithTax: number }[];
    customFields?: {
      tallyCustomName: string | null;
      tallyCustomSku: string | null;
      tallyUnitPrice: number | null;
      tallyPriceIncludesTax: boolean | null;
      tallyClientLineId: string | null;
    };
  }[];
  shippingLines: { shippingMethod: { name: string }; price: number; priceWithTax: number; discountedPrice: number; discountedPriceWithTax: number }[];
  surcharges: { id: string; description: string; sku: string; price: number; priceWithTax: number }[];
  subTotal: number;
  subTotalWithTax: number;
  shipping: number;
  shippingWithTax: number;
  taxSummary: { description: string; taxRate: number; taxBase: number; taxTotal: number }[];
  discounts: { description: string; amount: number; amountWithTax: number }[];
  couponCodes: string[];
  payments?: {
    id: string;
    method: string;
    amount: number;
    state: string;
    transactionId: string;
    createdAt: string;
    metadata: unknown;
    refunds: { id: string; createdAt?: string; total: number; items: number; shipping: number; adjustment: number; state: string; reason: string; metadata: unknown; lines: { orderLineId: string; quantity: number }[] }[];
  }[];
  fulfillments?: { id: string; state: string; method: string; trackingCode: string }[];
  customFields?: VendureOrderSummary['customFields'] & {
    tallyPayments: string | null;
    tallySnapshot: string | null;
    tallyShipping: string | null;
  };
  /** Only from `getVendureOrder` with `refundItemsLeft`, on a store that counts it: one row for each line. */
  refundItemsLeft?: VendureRefundItemsLeft[];
}

const ORDER_ROW_FIELDS = `
  id code state orderPlacedAt updatedAt currencyCode totalQuantity total totalWithTax
  customer { id firstName lastName emailAddress }
`;
const ORDER_CUSTOM_FIELDS = 'tallyClientOrderId tallySaleAt tallyRegisterId tallySessionId tallyCashierRef tallyRejected tallyRejectedClientOrderId';
const TALLY_ORDER_ROW_FIELDS = `${ORDER_ROW_FIELDS} customFields { ${ORDER_CUSTOM_FIELDS} }`;
const ORDER_DETAIL_FIELDS_START = `
  id code state active orderPlacedAt updatedAt currencyCode totalQuantity
  customer { id firstName lastName emailAddress }
  billingAddress { ${ADDR} } shippingAddress { ${ADDR} }
  lines {`;
const ORDER_DETAIL_FIELDS_END = `
    id quantity orderPlacedQuantity proratedUnitPrice proratedUnitPriceWithTax proratedLinePriceWithTax proratedLinePrice taxRate productVariant { id name sku }
    unitPrice unitPriceWithTax linePrice linePriceWithTax discountedLinePrice discountedLinePriceWithTax
    discounts { description amount amountWithTax }
  }
  shippingLines { shippingMethod { name } price priceWithTax discountedPrice discountedPriceWithTax }
  surcharges { id description sku price priceWithTax }
  subTotal subTotalWithTax shipping shippingWithTax total totalWithTax
  taxSummary { description taxRate taxBase taxTotal }
  discounts { description amount amountWithTax }
  couponCodes
  payments { id method amount state transactionId createdAt metadata refunds { id createdAt total items shipping adjustment state reason metadata lines { orderLineId quantity } } }
  fulfillments { id state method trackingCode }
`;
const ORDER_DETAIL_FIELDS = `${ORDER_DETAIL_FIELDS_START}${ORDER_DETAIL_FIELDS_END}`;
const TALLY_ORDER_DETAIL_FIELDS = `${ORDER_DETAIL_FIELDS_START}
  customFields { tallyCustomName tallyCustomSku tallyUnitPrice tallyPriceIncludesTax tallyClientLineId }
${ORDER_DETAIL_FIELDS_END} customFields { ${ORDER_CUSTOM_FIELDS} tallyPayments tallySnapshot tallyShipping }`;

const LIST_QUERY = `query Orders($options: OrderListOptions) {
  orders(options: $options) { items { ${ORDER_ROW_FIELDS} } totalItems }
}`;
const TALLY_LIST_QUERY = LIST_QUERY.replace(ORDER_ROW_FIELDS, TALLY_ORDER_ROW_FIELDS);
const CUSTOMER_LIST_QUERY = `query CustomerOrders($customerId: ID!, $options: OrderListOptions) {
  customer(id: $customerId) { orders(options: $options) { items { ${ORDER_ROW_FIELDS} } totalItems } }
}`;
const TALLY_CUSTOMER_LIST_QUERY = CUSTOMER_LIST_QUERY.replace(ORDER_ROW_FIELDS, TALLY_ORDER_ROW_FIELDS);
const DETAIL_LIST_QUERY = LIST_QUERY.replace(ORDER_ROW_FIELDS, ORDER_DETAIL_FIELDS);
const TALLY_DETAIL_LIST_QUERY = LIST_QUERY.replace(ORDER_ROW_FIELDS, TALLY_ORDER_DETAIL_FIELDS);
const CUSTOMER_DETAIL_LIST_QUERY = CUSTOMER_LIST_QUERY.replace(ORDER_ROW_FIELDS, ORDER_DETAIL_FIELDS);
const TALLY_CUSTOMER_DETAIL_LIST_QUERY = CUSTOMER_LIST_QUERY.replace(ORDER_ROW_FIELDS, TALLY_ORDER_DETAIL_FIELDS);
const DETAIL_QUERY = `query Order($id: ID!) {
  order(id: $id) { ${ORDER_DETAIL_FIELDS} }
}`;
const TALLY_DETAIL_QUERY = `query Order($id: ID!) {
  order(id: $id) { ${TALLY_ORDER_DETAIL_FIELDS} }
}`;
// One request, so the order and the count are of the same moment.
const COUNTED_DETAIL_QUERY = `query Order($id: ID!) {
  order(id: $id) { ${TALLY_ORDER_DETAIL_FIELDS} }
  tallyRefundItemsLeft(orderId: $id) { orderLineId quantityLeft uncertain quantity lineTotalWithTax cancelled discountQuantity refundAsAmount }
}`;

export const UNEXPECTED_REFUND_COUNT = 'Vendure sent an unexpected refund count';

export async function listVendureOrders(context: SyncContext, options: VendureOrderListOptions = {}): Promise<VendureOrderList<VendureOrderSummary>> {
  return listOrders(context, options, LIST_QUERY, TALLY_LIST_QUERY, CUSTOMER_LIST_QUERY, TALLY_CUSTOMER_LIST_QUERY);
}

/** As listVendureOrders, with each row's full detail (the getVendureOrder fields): one request per page. */
export async function listVendureOrderDetails(context: SyncContext, options: VendureOrderListOptions = {}): Promise<VendureOrderList<VendureOrder>> {
  return listOrders(context, options, DETAIL_LIST_QUERY, TALLY_DETAIL_LIST_QUERY, CUSTOMER_DETAIL_LIST_QUERY, TALLY_CUSTOMER_DETAIL_LIST_QUERY);
}

async function listOrders<T>(
  context: SyncContext, options: VendureOrderListOptions,
  listQuery: string, tallyListQuery: string, customerListQuery: string, tallyCustomerListQuery: string,
): Promise<VendureOrderList<T>> {
  const skip = Math.max(0, Math.trunc(Number.isFinite(options.skip) ? options.skip! : 0));
  const take = Math.max(1, Math.min(100, Math.trunc(Number.isFinite(options.take) ? options.take! : 25)));
  const date = options.orderPlacedAt;
  const orderPlacedAt = {
    ...(date?.after !== undefined ? { after: date.after } : {}),
    ...(date?.before !== undefined ? { before: date.before } : {}),
    ...(date?.between !== undefined ? { between: date.between } : {}),
  };
  const q = options.search?.trim();
  const filter = {
    orderPlacedAt: Object.keys(orderPlacedAt).length ? orderPlacedAt : { isNull: false },
    ...(options.state?.length ? { state: { in: options.state } } : {}),
    ...(options.tallyRegisterId ? { tallyRegisterId: { eq: options.tallyRegisterId } } : {}),
    ...(options.tallyCashierRef ? { tallyCashierRef: { eq: options.tallyCashierRef } } : {}),
    // Vendure's customer orders route has no customerLastName filter.
    ...(q && options.customerId ? { code: { contains: q } } : {}),
    ...(q && !options.customerId ? { _or: [{ code: { contains: q } }, { customerLastName: { contains: q } }] } : {}),
  };
  const variables = {
    options: { skip, take, sort: { orderPlacedAt: 'DESC', id: 'DESC' }, filter },
    ...(options.customerId ? { customerId: options.customerId } : {}),
  };
  const query = options.customerId
    ? (options.tallyFields === false ? customerListQuery : tallyCustomerListQuery)
    : (options.tallyFields === false ? listQuery : tallyListQuery);
  const body = await gql(context, query, variables);
  if (options.customerId && body?.data?.customer === null) return { items: [], totalItems: 0 };
  const result = options.customerId ? body?.data?.customer?.orders : body?.data?.orders;
  if (!result || typeof result !== 'object' || !Array.isArray(result.items) || typeof result.totalItems !== 'number') {
    throw new Error('Vendure sent an unexpected orders response');
  }
  return { items: result.items, totalItems: result.totalItems };
}

function isRefundCount(rows: unknown, lines: VendureOrder['lines']): rows is VendureRefundItemsLeft[] {
  if (!Array.isArray(rows)) return false;
  const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
  const valid = rows.every(row => typeof row === 'object' && row !== null && typeof row.orderLineId === 'string'
    && typeof row.uncertain === 'boolean' && typeof row.refundAsAmount === 'boolean'
    && [row.quantityLeft, row.quantity, row.cancelled, row.discountQuantity].every(count)
    && row.quantityLeft <= row.quantity && Number.isSafeInteger(row.lineTotalWithTax));
  if (!valid) return false;
  const ids = new Set(rows.map(row => row.orderLineId));
  return ids.size === rows.length && (!rows.length || lines.every(line => ids.has(line.id)));
}

/**
 * One order in full. `refundItemsLeft: true` also asks for the store's own count of what is left to refund when the
 * store has that capability (and `tallyFields` is not false); the order carries it unless the store counts nothing for it.
 * A malformed count throws and is never replaced by adding up refunds: a wrong count pays a customer wrongly.
 */
export async function getVendureOrder(context: SyncContext, id: string, options?: { tallyFields?: boolean; refundItemsLeft?: boolean }): Promise<VendureOrder | null> {
  const counted = options?.refundItemsLeft === true && options.tallyFields !== false && context.capabilities?.refundItemsLeft === true;
  const body = await gql(context, counted ? COUNTED_DETAIL_QUERY : options?.tallyFields === false ? DETAIL_QUERY : TALLY_DETAIL_QUERY, { id });
  const order = body?.data?.order;
  if (order === null) return null;
  if (typeof order !== 'object' || typeof order?.id !== 'string') {
    throw new Error('Vendure sent an unexpected order response');
  }
  if (!counted) return order;
  const rows: unknown = body.data.tallyRefundItemsLeft;
  if (!isRefundCount(rows, order.lines)) throw new Error(UNEXPECTED_REFUND_COUNT);
  // Empty: not a till order, or not in this channel, so its refunds are added up as on a store without the count.
  return rows.length ? { ...order, refundItemsLeft: rows } : order;
}
