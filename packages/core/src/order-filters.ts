import type { ListOrdersQuery, OrderFilterField, OrderSort, OrderSortKey } from './types/orders';

/** Every ListOrdersQuery filter field, in the order refusals name them. */
export const ORDER_FILTER_FIELDS: readonly OrderFilterField[] = [
  'status', 'customerId', 'cashierId', 'registerId', 'paymentMethod', 'storeId', 'createdVia', 'dateRange', 'modifiedAfter',
];

/** Every OrderSortKey, closed. */
export const ORDER_SORT_KEYS: readonly OrderSortKey[] = ['date', 'modified', 'number', 'status', 'customer', 'total', 'paymentMethod'];

/** listOrders was asked for a sort the connector does not list (`TallyConnector.orderSorts`). */
export class UnsupportedOrderSortError extends Error {
  readonly code = 'unsupported_order_sort';
  constructor(readonly sort: OrderSort) { super(`listOrders does not support sort ${sort.key} ${sort.direction}`); this.name = 'UnsupportedOrderSortError'; }
}

/** listOrders was asked to filter by fields the connector does not support (`TallyConnector.orderFilters`). */
export class UnsupportedOrderFilterError extends Error {
  readonly code = 'unsupported_order_filter';
  readonly fields: OrderFilterField[];
  constructor(fields: OrderFilterField[]) {
    super(`listOrders does not support: ${fields.join(', ')}`);
    this.name = 'UnsupportedOrderFilterError';
    this.fields = fields;
  }
}

/** listRefunds cannot read this store's refunds (for example, a plugin too old to serve them). The app treats it as an absent listRefunds. */
export class StoreRefundsUnsupportedError extends Error {
  readonly code = 'store_refunds_unsupported';
  constructor(message: string) { super(message); this.name = 'StoreRefundsUnsupportedError'; }
}

/** The filter fields a query sets (a field counts when its value is not undefined; dateRange counts when after or before is set). */
export function orderFilterFields(query: ListOrdersQuery | undefined): OrderFilterField[] {
  if (!query) return [];
  return ORDER_FILTER_FIELDS.filter((field) => {
    if (field === 'dateRange') return query.dateRange?.after !== undefined || query.dateRange?.before !== undefined;
    return query[field] !== undefined;
  });
}

/**
 * Throws UnsupportedOrderFilterError naming every set field not in `supported`, in OrderFilterField order. A connector
 * calls this first in listOrders. An empty string is a set value, so it is refused too. When `dateRange` is set and
 * supported, it is checked with `assertOrderDateRange`; a set and supported `modifiedAfter` must be a UTC instant
 * ending in Z, as a `dateRange` end must.
 * After filter refusals and before date checks, a malformed sort throws TypeError; a pair not in `sorts` throws UnsupportedOrderSortError.
 */
export function assertOrderFiltersSupported(query: ListOrdersQuery | undefined, supported: readonly OrderFilterField[] | undefined, sorts?: readonly OrderSort[]): void {
  const set = orderFilterFields(query);
  const missing = set.filter((field) => !supported?.includes(field));
  if (missing.length > 0) throw new UnsupportedOrderFilterError(missing);
  const sort = query?.sort;
  if (sort !== undefined) {
    if (typeof sort !== 'object' || sort === null || !ORDER_SORT_KEYS.includes(sort.key) || (sort.direction !== 'asc' && sort.direction !== 'desc')) {
      throw new TypeError(`sort must be { key: OrderSortKey, direction: 'asc' | 'desc' }: ${describeSort(sort)}`);
    }
    if (!sorts?.some(({ key, direction }) => key === sort.key && direction === sort.direction)) throw new UnsupportedOrderSortError(sort);
  }
  if (set.includes('dateRange')) assertOrderDateRange(query?.dateRange);
  if (set.includes('modifiedAfter')) instantMs('modifiedAfter', query?.modifiedAfter);
}

function describeSort(sort: unknown): string {
  try { return JSON.stringify(sort); } catch {
    try { return Object.prototype.toString.call(sort); } catch { return '[unprintable]'; }
  }
}

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

function instantMs(label: 'dateRange.after' | 'dateRange.before' | 'modifiedAfter', value: unknown): number {
  const ms = typeof value === 'string' && UTC_INSTANT.test(value) ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(ms)) throw new TypeError(`${label} must be an ISO 8601 UTC instant ending in Z: ${String(value)}`);
  return ms;
}

/**
 * Throws a TypeError for a dateRange end that is not an ISO UTC instant ending in Z, or after > before. `after` equal
 * to `before` passes: an empty range is the caller's business.
 */
export function assertOrderDateRange(range: ListOrdersQuery['dateRange']): void {
  const after = range?.after === undefined ? undefined : instantMs('dateRange.after', range.after);
  const before = range?.before === undefined ? undefined : instantMs('dateRange.before', range.before);
  if (after !== undefined && before !== undefined && after > before) {
    throw new TypeError(`dateRange.after (${range?.after}) is later than dateRange.before (${range?.before})`);
  }
}
