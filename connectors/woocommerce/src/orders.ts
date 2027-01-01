import {
  assertOrderFiltersSupported, CustomerServiceError, minorUnitDigits,
  type OrderFilterField, type OrderSort, type OrderSortKey, type PaymentMethodKind, type StoreOrder, type StoreOrderLine, type SyncContext, type TallyConnector,
} from '@tallyui/core';
import { customerRequest, fromWooAddress, fromWooTaxIds } from './customers';
import { wooMinorFromDecimal } from './commands/transport';
import { WCPOS_UUID_META_KEY } from './replication/products';

type Row = Record<string, unknown>;

const MAX_PER_PAGE = 100;

const unexpected = () => new CustomerServiceError('server', 'unexpected response');
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);
const nonEmpty = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : undefined);
const positiveId = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? String(value) : undefined);

export function minor(text: unknown, currency: string): number {
  if (typeof text !== 'string') throw unexpected();
  const trimmed = text.trim();
  const negative = /^-\d/.test(trimmed);
  const value = wooMinorFromDecimal(negative ? trimmed.slice(1) : trimmed, currency);
  if (value === undefined) throw unexpected();
  return negative && value !== 0 ? -value : value;
}

// Sum two WooCommerce decimal strings (WCPOS stores 6dp) exactly, then round half away from zero to minor units.
function decimalSumMinor(a: unknown, b: unknown, currency: string): number {
  const parts = [a, b].map((text) => /^(-?)(\d+)(?:\.(\d+))?$/.exec(typeof text === 'string' ? text.trim() : ''));
  const scale = Math.max(minorUnitDigits(currency), ...parts.map((part) => part?.[3]?.length ?? 0));
  let total = 0n;
  for (const part of parts) {
    if (!part) throw unexpected();
    total += BigInt(`${part[1]}${part[2]}${(part[3] ?? '').padEnd(scale, '0')}`);
  }
  const divisor = 10n ** BigInt(scale - minorUnitDigits(currency));
  const rounded = ((total < 0n ? -total : total) + divisor / 2n) / divisor;
  return Number(total < 0n ? -rounded : rounded);
}

/** The tax such that net + tax is the gross rounded once, exactly. */
const grossTax = (net: unknown, tax: unknown, currency: string) => decimalSumMinor(net, tax, currency) - minor(net, currency);

function posUuid(metaData: unknown): string | undefined {
  const entry = rows(metaData).find((meta) => meta.key === WCPOS_UUID_META_KEY && nonEmpty(meta.value));
  return entry ? (entry.value as string) : undefined;
}

/** The first `meta_data` value for `key` when it is a non-empty string. */
const metaText = (metaData: unknown, key: string) => nonEmpty(rows(metaData).find((meta) => meta.key === key)?.value);
/** A WordPress id held as text; WooCommerce writes 0 for "none". */
const wpId = (value: string | undefined) => (value && /^\d+$/.test(value) && value !== '0' ? value : undefined);

// COD is cash the cashier holds (desk ruling 21 Dec (a), ADR-106).
export const PAYMENT_KINDS: Record<string, PaymentMethodKind> = { pos_cash: 'cash', pos_card: 'external', cod: 'cash' };
const paymentTitle = (method: string, title: string | undefined) =>
  title ? { title, ...(method === 'cod' ? { printTitle: true as const } : {}) } : {};

/** Ledger rows that hold no money; every other status (captured, authorized, pending, refunded, …) means money moved or may. */
export const LEDGER_NO_MONEY_STATUSES = new Set(['failed', 'voided']);
/** Only an explicit null or empty date is unpaid; an absent key is an incomplete record, and the check fails closed. */
export const blankPaidDate = (value: unknown) => value === null || value === '';

/** The `_wcpos_payments` ledger: absent, readable (schema 1 with a payments array), or present but unreadable. */
export function paymentLedger(metaData: unknown): { present: boolean; payments: unknown[] | null } {
  const entry = rows(metaData).find((meta) => meta.key === '_wcpos_payments');
  if (!entry) return { present: false, payments: null };
  const value = entry.value;
  return { present: true, payments: isRow(value) && value.schema === 1 && Array.isArray(value.payments) ? value.payments : null };
}

/** The rows of a changed payment method that no longer stand: a captured reversal and the payment it names (#3613). */
export function reversedPayments(payments: Row[]): Set<Row> {
  const reversals = new Set(payments.filter((row) => row.status === 'captured' && nonEmpty(row.reverses)));
  const reversed = new Set([...reversals].map((row) => nonEmpty(row.reverses)?.toLowerCase()));
  return new Set(payments.filter((row) => reversals.has(row) || reversed.has(nonEmpty(row.id)?.toLowerCase())));
}

/** Captured rows are the store's counting rule; with none, its paid state decides, as its balance and reopen adoption do. */
function storePayments(raw: Row, currency: string, totalMinor: number): StoreOrder['payments'] {
  const { payments } = paymentLedger(raw.meta_data);
  const captured = payments ? rows(payments).filter((row) => row.status === 'captured') : [];
  if (captured.length) {
    // "Change tender" keeps the old payment and adds its reversal; neither stands, so list neither, as WCPOS does.
    const reversed = reversedPayments(captured);
    const standing = captured.filter((row) => !reversed.has(row));
    const title = standing.every((row) => row.method_id === raw.payment_method) ? nonEmpty(raw.payment_method_title) : undefined;
    return standing.map((row) => {
      const method = nonEmpty(row.method_id);
      if (!method || (typeof row.currency === 'string' && row.currency !== currency)) throw unexpected();
      const kind = PAYMENT_KINDS[method];
      const id = nonEmpty(row.id);
      return {
        ...(id ? { id } : {}),
        method, ...paymentTitle(method, title), ...(kind ? { kind } : {}), amountMinor: minor(row.amount, currency),
      };
    });
  }
  const method = nonEmpty(raw.payment_method);
  const title = nonEmpty(raw.payment_method_title);
  const kind = method ? PAYMENT_KINDS[method] : undefined;
  return method && (nonEmpty(raw.date_paid_gmt) || nonEmpty(raw.date_paid)) ? [{
    method, ...paymentTitle(method, title), ...(kind ? { kind } : {}), amountMinor: totalMinor,
  }] : [];
}

/** Reads a WooCommerce `*_gmt` date: a value with no zone suffix is UTC. */
export const gmtDate = (text: string) => new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text}Z`);

/** A `*_gmt` field as an ISO instant; undefined when it is null, empty or unreadable. */
export function gmtInstant(value: unknown): string | undefined {
  const text = nonEmpty(value);
  const date = text ? gmtDate(text) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : undefined;
}

/** Maps a WooCommerce order resource (as WCPOS `wcpos/v2/orders` serves it) to a `StoreOrder` (ADR-081). */
export function toWooStoreOrder(raw: unknown): StoreOrder {
  if (!isRow(raw) || raw.id === undefined || raw.id === null || typeof raw.currency !== 'string' || typeof raw.date_created_gmt !== 'string') {
    throw unexpected();
  }
  const currency = raw.currency;
  const placed = gmtDate(raw.date_created_gmt);
  if (Number.isNaN(placed.getTime())) throw unexpected();
  const paidAt = gmtInstant(raw.date_paid_gmt);
  const modifiedAt = gmtInstant(raw.date_modified_gmt);
  const completedAt = gmtInstant(raw.date_completed_gmt);
  const customerNote = nonEmpty(raw.customer_note);

  const billing = isRow(raw.billing) ? raw.billing : {};
  const customerId = positiveId(raw.customer_id);
  const name = [billing.first_name, billing.last_name].filter((part) => typeof part === 'string').join(' ').trim();
  const email = nonEmpty(billing.email);
  const taxIds = fromWooTaxIds(raw.tax_ids);
  const customer = customerId || name || email || taxIds.length
    ? { ...(customerId ? { id: customerId } : {}), ...(name ? { name } : {}), ...(email ? { email } : {}), ...(taxIds.length ? { taxIds } : {}) }
    : null;
  // The order's own addresses, as the store holds them; a value that is not a row counts as none.
  const address = (value: unknown, kind: 'billing' | 'shipping') =>
    (isRow(value) ? fromWooAddress(value as Parameters<typeof fromWooAddress>[0], kind) : undefined);
  const billingAddress = address(raw.billing, 'billing');
  const shippingAddress = address(raw.shipping, 'shipping');

  const clientOrderId = posUuid(raw.meta_data);
  const cashierId = wpId(metaText(raw.meta_data, '_pos_user'));
  const storeId = wpId(metaText(raw.meta_data, '_pos_store'));
  const registerId = metaText(raw.meta_data, '_wcpos_register');
  const revision = nonEmpty(raw._rxdb_revision);
  const createdVia = nonEmpty(raw.created_via);
  const totalMinor = minor(raw.total, currency);
  const ledger = paymentLedger(raw.meta_data);
  const paymentRecordUnreadable = ledger.present && ledger.payments === null;

  return {
    id: String(raw.id),
    reference: String(raw.number ?? raw.id),
    ...(clientOrderId ? { clientOrderId } : {}),
    ...(cashierId ? { cashierId } : {}),
    ...(storeId ? { storeId } : {}),
    ...(registerId ? { registerId } : {}),
    ...(revision ? { revision } : {}),
    status: String(raw.status),
    placedAt: placed.toISOString(),
    ...(paidAt ? { paidAt } : {}),
    ...(modifiedAt ? { modifiedAt } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(customerNote ? { customerNote } : {}),
    currency,
    pricesIncludeTax: raw.prices_include_tax === true,
    ...(metaText(raw.meta_data, 'is_vat_exempt') === 'yes' ? { taxExempt: true as const } : {}),
    customer,
    ...(billingAddress ? { billingAddress } : {}),
    ...(shippingAddress ? { shippingAddress } : {}),
    lines: rows(raw.line_items).map((line): StoreOrderLine => {
      const clientLineId = posUuid(line.meta_data);
      const productId = positiveId(line.product_id);
      const variantId = positiveId(line.variation_id) ?? productId;
      const sku = nonEmpty(line.sku);
      return {
        id: String(line.id),
        ...(clientLineId ? { clientLineId } : {}),
        ...(productId ? { productId } : {}),
        ...(variantId ? { variantId } : {}),
        name: String(line.name),
        ...(sku ? { sku } : {}),
        quantity: Number(line.quantity),
        subtotalMinor: minor(line.subtotal, currency),
        subtotalTaxMinor: grossTax(line.subtotal, line.subtotal_tax, currency),
        totalMinor: minor(line.total, currency),
        taxMinor: grossTax(line.total, line.total_tax, currency),
      };
    }),
    fees: rows(raw.fee_lines).map((fee) => ({
      ...(positiveId(fee.id) ? { id: positiveId(fee.id) } : {}),
      ...(fee.tax_status === 'taxable' || fee.tax_status === 'none' ? { taxStatus: fee.tax_status } : {}),
      ...(nonEmpty(fee.tax_class) ? { taxClass: nonEmpty(fee.tax_class) } : {}),
      name: String(fee.name), totalMinor: minor(fee.total, currency), taxMinor: grossTax(fee.total, fee.total_tax, currency),
    })),
    shipping: rows(raw.shipping_lines).map((line) => ({
      ...(positiveId(line.id) ? { id: positiveId(line.id) } : {}),
      ...(line.tax_status === 'taxable' || line.tax_status === 'none' ? { taxStatus: line.tax_status } : {}),
      ...(nonEmpty(line.method_id) ? { methodId: nonEmpty(line.method_id) } : {}),
      name: String(line.method_title), totalMinor: minor(line.total, currency), taxMinor: grossTax(line.total, line.total_tax, currency),
    })),
    coupons: rows(raw.coupon_lines).map((coupon) => ({
      code: String(coupon.code),
      discountMinor: minor(coupon.discount, currency),
      discountTaxMinor: grossTax(coupon.discount, coupon.discount_tax, currency),
    })),
    taxLines: rows(raw.tax_lines).map((tax) => {
      const code = nonEmpty(tax.rate_code);
      return {
        label: String(tax.label),
        ...(code ? { code } : {}),
        ratePpm: typeof tax.rate_percent === 'number' && Number.isFinite(tax.rate_percent) ? Math.round(tax.rate_percent * 10000) : 0,
        amountMinor: minor(tax.tax_total, currency) + minor(tax.shipping_tax_total, currency),
      };
    }),
    discountMinor: minor(raw.discount_total, currency),
    discountTaxMinor: minor(raw.discount_tax, currency),
    taxMinor: minor(raw.total_tax, currency),
    totalMinor,
    payments: storePayments(raw, currency, totalMinor),
    ...(paymentRecordUnreadable ? { paymentRecordUnreadable: true } : {}),
    ...(typeof raw.needs_payment === 'boolean' ? { needsPayment: raw.needs_payment } : {}),
    ...(createdVia ? { createdVia } : {}),
    refunds: rows(raw.refunds).map((refund) => {
      const reason = nonEmpty(refund.reason);
      return { id: String(refund.id), amountMinor: Math.abs(minor(refund.total, currency)), ...(reason ? { reason } : {}) };
    }),
  };
}

const wholeNumber = (value: number | undefined, fallback: number) => (value === undefined || !Number.isFinite(value) ? fallback : Math.trunc(value));

/**
 * The ListOrdersQuery filters this connector sends to `wcpos/v2/orders`. `paymentMethod` is sent as `payment_method`,
 * which matches the order's gateway or any split tender's. WCPOS 2.0 also accepts `pos_register`, but it is not listed:
 * `pos_register` matches only the `_wcpos_register` meta, which orders TallyUI rings never carry (ADR-090 decision 6),
 * so a register filter would hide them.
 */
export const WOO_ORDER_FILTERS: readonly OrderFilterField[] = ['status', 'customerId', 'cashierId', 'storeId', 'createdVia', 'paymentMethod', 'dateRange', 'modifiedAfter'];

/** Each core sort key as the `orderby` that `wcpos/v2/orders` takes. */
const WOO_ORDER_BY: Record<OrderSortKey, string> = {
  date: 'date', modified: 'modified', number: 'id', status: 'status', customer: 'customer_id', total: 'total', paymentMethod: 'payment_method',
};

/** The ListOrdersQuery sorts this connector sends to `wcpos/v2/orders`: every key of `WOO_ORDER_BY`, both directions. */
export const WOO_ORDER_SORTS: readonly OrderSort[] = (Object.keys(WOO_ORDER_BY) as OrderSortKey[])
  .flatMap((key): OrderSort[] => [{ key, direction: 'asc' }, { key, direction: 'desc' }]);

/** A validated UTC instant, rounded up to the whole second and shifted by `shiftSeconds`, as `YYYY-MM-DDTHH:MM:SS` in UTC. */
export const wooGmtSecond = (instant: string, shiftSeconds: number) =>
  new Date((Math.ceil(Date.parse(instant) / 1000) + shiftSeconds) * 1000).toISOString().slice(0, 19);

/** WCPOS `wcpos/v2/orders`: order history, read-only (ADR-081). */
export function createWooOrders(): Required<Pick<TallyConnector, 'listOrders' | 'getOrders'>> {
  return {
    /**
     * Filters on the server: status, customerId (customer), cashierId (pos_cashier), storeId (pos_store), createdVia
     * (created_via), paymentMethod (payment_method), dateRange and modifiedAfter (modified_after); any other filter field is refused. A customer, cashier or store id that is not
     * all digits, or an empty status, createdVia or paymentMethod, matches no order, so it resolves an empty page without a request. dateRange is sent in GMT (dates_are_gmt): WooCommerce compares
     * whole seconds strictly, so the inclusive `after` goes as its instant rounded up to the second minus one second,
     * and the exclusive `before` as its instant rounded up to the second. modifiedAfter is inclusive too, so it is sent
     * rounded as `after` is. It sorts by date, modified, number (the order id), status, customer (the customer id),
     * total and paymentMethod, each ascending or descending, and newest first by date without a sort.
     */
    async listOrders(context: SyncContext, query = {}) {
      assertOrderFiltersSupported(query, WOO_ORDER_FILTERS, WOO_ORDER_SORTS);
      if (query.status === '' || query.createdVia === '' || query.paymentMethod === '') return { orders: [], hasMore: false };
      const page = Math.max(1, wholeNumber(query.page, 1));
      const perPage = Math.max(1, Math.min(MAX_PER_PAGE, wholeNumber(query.perPage, 25)));
      const { key, direction }: OrderSort = query.sort ?? { key: 'date', direction: 'desc' };
      const params = new URLSearchParams({ page: String(page), per_page: String(perPage), orderby: WOO_ORDER_BY[key], order: direction });
      const search = query.search?.trim();
      if (search) params.set('search', search);
      if (query.status !== undefined) params.set('status', query.status);
      const ids = [['customer', query.customerId], ['pos_cashier', query.cashierId], ['pos_store', query.storeId]] as const;
      for (const [param, id] of ids) {
        if (id === undefined) continue;
        if (!/^\d+$/.test(id)) return { orders: [], hasMore: false };
        params.set(param, id);
      }
      if (query.createdVia !== undefined) params.set('created_via', query.createdVia);
      if (query.paymentMethod !== undefined) params.set('payment_method', query.paymentMethod);
      const { after, before } = query.dateRange ?? {};
      if (after !== undefined || before !== undefined || query.modifiedAfter !== undefined) params.set('dates_are_gmt', 'true');
      if (after !== undefined) params.set('after', wooGmtSecond(after, -1));
      if (before !== undefined) params.set('before', wooGmtSecond(before, 0));
      if (query.modifiedAfter !== undefined) params.set('modified_after', wooGmtSecond(query.modifiedAfter, -1));
      const { body, headers } = await customerRequest(context, `orders?${params}`, { method: 'GET' });
      if (!Array.isArray(body)) throw unexpected();
      let unreadable = 0;
      const orders = body.flatMap((row) => {
        try {
          return [toWooStoreOrder(row)];
        } catch (error) {
          if (!(error instanceof CustomerServiceError)) throw error;
          unreadable += 1;
          return [];
        }
      });
      const totalPages = headers.get('X-WP-TotalPages');
      const hasMore = totalPages !== null && /^\d+$/.test(totalPages.trim())
        ? page < Number.parseInt(totalPages, 10)
        : body.length === perPage;
      // X-WP-Total counts every order the query matches.
      const total = headers.get('X-WP-Total');
      return { orders, hasMore, ...(unreadable ? { unreadable } : {}), ...(total && /^\d+$/.test(total) ? { total: Number(total) } : {}) };
    },

    async getOrders(context: SyncContext, ids: readonly string[], { onUnreadable } = {}) {
      const wanted = [...new Set(ids.filter((id) => /^[1-9]\d*$/.test(id)))];
      const found = new Map<string, StoreOrder>();
      for (let start = 0; start < wanted.length; start += MAX_PER_PAGE) {
        const chunk = wanted.slice(start, start + MAX_PER_PAGE);
        // The ids are digits only, so the comma-joined list needs no encoding.
        const { body } = await customerRequest(context, `orders?include=${chunk.join(',')}&per_page=${chunk.length}`, { method: 'GET' });
        if (!Array.isArray(body)) throw unexpected();
        for (const row of body) {
          let order: StoreOrder;
          try {
            order = toWooStoreOrder(row);
          } catch (error) {
            if (!onUnreadable || !(error instanceof CustomerServiceError) || !isRow(row)) throw error;
            const id = String(row.id);
            if (!chunk.includes(id)) throw error;
            onUnreadable(id);
            continue;
          }
          found.set(order.id, order);
        }
      }
      return wanted.flatMap((id) => found.get(id) ?? []);
    },
  };
}
