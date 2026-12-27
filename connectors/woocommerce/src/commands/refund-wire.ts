import { minorUnitDigits, priceRefund, refundableLines, type EarlierRefund, type OrderRefundPayload,
  type OrderRefundWire, type StoreOrder, type SyncContext } from '@tallyui/core';
import { customerRequest } from '../customers';
import { LEDGER_NO_MONEY_STATUSES, minor, paymentLedger, PAYMENT_KINDS, toWooStoreOrder } from '../orders';
import { wooDecimal } from './register-transport';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Gateway = { methodId: string; name: string; cash: boolean };
// `provider`: a payment provider could refund it. `held`: it held money.
type PaymentFacts = { cash: boolean; provider: boolean; held: boolean };
export type WooRefundData = {
  format: 'woo-refund-1'; orderId: string; currency: string; totalMinor: number;
  knownRefundIds: string[]; storeTime?: number;
  gateway: Gateway; payments: Array<Gateway & PaymentFacts & { id: string; page: boolean }>;
  body: {
    amount: string; reason: string; refund_destination: OrderRefundPayload['destination']; api_refund: boolean; api_restock: boolean;
    line_items: Array<{ id: number; quantity: number; refund_total: string; refund_tax: Array<{ id: number; refund_total: string }> }>;
    meta_data: Array<{ key: string; value: string }>;
  };
};

export class WooRefundBuildError extends Error {
  name = 'WooRefundBuildError';
  constructor(readonly field: string, message: string) { super(message); }
}

/** Classifies a payment record row for both the build and the read. */
export function paymentFacts(row: Record<string, unknown>, method: string): PaymentFacts {
  const cash = ('kind' in row ? row.kind : PAYMENT_KINDS[method]) === 'cash';
  // A provider can handle its own manual or cash payments.
  const named = row.provider != null && row.provider !== '';
  return { cash, provider: named || (!cash && row.capture_mode !== 'manual'), held: !LEDGER_NO_MONEY_STATUSES.has(row.status as string) };
}

async function earlierRefunds(context: SyncContext, order: StoreOrder, partQuantities: boolean | undefined) {
  const unreadable = () => new WooRefundBuildError('refunds', 'The store could not show all earlier refunds for this order.');
  const missing = new Set(order.refunds.map(refund => refund.id));
  if (missing.size !== order.refunds.length) throw unreadable();
  const earlier: EarlierRefund[] = [];
  // Per order line: the money given back, and how many refund lines had a quantity.
  const given = new Map<string, { minor: number; counted: number }>();
  let refunded = 0, pages = 1;
  for (let page = 1; page <= pages; page++) {
    const { body, headers } = await customerRequest(context, `refunds?parent=${order.id}&per_page=100&dp=6&page=${page}`, { method: 'GET' });
    if (!Array.isArray(body)) throw unreadable();
    const header = headers.get('X-WP-TotalPages')?.trim();
    const count = header && /^\d+$/.test(header) ? Number(header) : NaN;
    if (Number.isSafeInteger(count) && count >= page) pages = Math.max(pages, count);
    else if (body.length >= 100) throw unreadable();
    for (const row of body) {
      if (!Number.isSafeInteger(row?.id) || row.id <= 0 || !missing.delete(String(row.id))
        || String(row.parent_id) !== order.id || !Array.isArray(row.line_items)) throw unreadable();
      try { refunded += Math.abs(minor(row.amount, order.currency)); } catch { throw unreadable(); }
      const lines = [];
      for (const item of row.line_items) {
        if (!(partQuantities ? Number.isFinite(item?.quantity) : Number.isSafeInteger(item?.quantity)) || item.quantity > 0) throw unreadable();
        const source = Array.isArray(item.meta_data) && item.meta_data.find((meta: { key: string }) => meta?.key === '_refunded_item_id')?.value;
        if ((typeof source !== 'number' && typeof source !== 'string') || !order.lines.some(line => line.id === String(source))) {
          if (item.quantity === 0) continue; // An amount alone, and it cannot be put to a line.
          throw unreadable();
        }
        const back = given.get(String(source)) ?? { minor: 0, counted: 0 };
        given.set(String(source), back);
        try { back.minor += Math.abs(minor(item.total, order.currency) + minor(item.total_tax, order.currency)); } catch { throw unreadable(); }
        if (item.quantity === 0) continue; // Money without a returned quantity.
        back.counted++;
        lines.push({ orderLineId: String(source), quantity: -item.quantity });
      }
      earlier.push({ lines });
    }
  }
  if (missing.size) throw unreadable();
  return { earlier, refunded, given };
}

function refundTax(taxes: unknown, taxMinor: number, digits: number) {
  const unreadable = () => new WooRefundBuildError('refund_tax', 'The tax rates for this item could not be read.');
  if (taxes != null && !Array.isArray(taxes)) throw unreadable();
  const rates = (taxes ?? []).map(rate => {
    if (!Number.isSafeInteger(rate?.id) || rate.id <= 0 || typeof rate.total !== 'string' || !/^(\d+(\.\d{1,6})?)?$/.test(rate.total)) {
      throw unreadable();
    }
    const [whole, fraction = ''] = rate.total.split('.');
    return { id: rate.id, weight: BigInt(whole + fraction.padEnd(6, '0')) };
  });
  const sum = rates.reduce((total, rate) => total + rate.weight, 0n);
  if (!taxMinor) return [];
  if (!sum || taxMinor < 0) throw unreadable();
  let leftover = BigInt(taxMinor);
  const shares = rates.map(({ id, weight }) => {
    const product = BigInt(taxMinor) * weight;
    leftover -= product / sum;
    return { id, amount: product / sum, remainder: product % sum };
  });
  // Stable sort breaks ties in rate order. Keep the original order in the body.
  const ranked = [...shares].sort((a, b) => a.remainder > b.remainder ? -1 : a.remainder < b.remainder ? 1 : 0);
  for (let i = 0; i < leftover; i++) ranked[i].amount++;
  return shares.filter(rate => rate.amount > 0n).map(({ id, amount }) => ({ id, refund_total: wooDecimal(Number(amount), digits) }));
}

/** Build only once (#2331). WCPOS hashes the body in the order sent under this command's key. */
export async function wooRefundToStore(context: SyncContext, payload: OrderRefundPayload,
  { currency, partQuantities }: {
    currency: string;
    /** Pass true only while the store's decimalQuantity capability is 1, read afresh: with the setting off WooCommerce cuts a quantity to a whole number and still pays all the money. */
    partQuantities?: boolean;
  }): Promise<OrderRefundWire> {
  const { orderId, lines, totalMinor, destination, reason } = payload;
  if (!/^\d+$/.test(orderId)) throw new WooRefundBuildError('orderId', 'The order number must contain only digits.');
  if (payload.shippingMinor > 0) throw new WooRefundBuildError('shippingMinor', 'Shipping cannot be refunded here.');
  if (payload.adjustmentMinor !== 0) throw new WooRefundBuildError('adjustmentMinor', 'Refund adjustments are not supported.');
  if (payload.cashRoundingMinor) throw new WooRefundBuildError('cashRoundingMinor', 'This refund includes unsupported cash rounding.');
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) throw new WooRefundBuildError('totalMinor', 'The refund must be more than zero.');
  if (!lines.length) throw new WooRefundBuildError('lines', 'Select at least one item to refund.');
  const restock = lines[0].restock;
  if (lines.some(line => line.restock !== restock)) {
    throw new WooRefundBuildError('restock', 'Refund restocked items and items that are not restocked separately.');
  }

  const { body, headers } = await customerRequest(context, `orders?include=${orderId}&per_page=1&dp=6`, { method: 'GET' });
  const storeTime = Date.parse(headers.get('Date') ?? '');
  const raw = Array.isArray(body) && body[0];
  if (!raw || String(raw.id) !== orderId) throw new WooRefundBuildError('orderId', `Order ${orderId} was not found.`);
  if (raw.currency !== currency) throw new WooRefundBuildError('currency', `Order currency does not match ${currency}.`);
  let order: StoreOrder;
  try { order = toWooStoreOrder(raw); } catch { throw new WooRefundBuildError('orderId', 'The order could not be read.'); }
  if (!Array.isArray(raw.refunds) || raw.refunds.length !== order.refunds.length) {
    throw new WooRefundBuildError('refunds', 'The earlier refunds on this order could not be read.');
  }

  const methodId = raw.payment_method ?? '';
  const gateway = { methodId, name: raw.payment_method_title ?? methodId, cash: PAYMENT_KINDS[methodId] === 'cash' };
  const ledger = paymentLedger(raw.meta_data);
  const badLedger = () => new WooRefundBuildError('payments', 'The payment record for this order could not be read.');
  if (ledger.present && !ledger.payments) throw badLedger();
  const payments: WooRefundData['payments'] = [];
  for (const row of ledger.payments ?? []) {
    if (!row || typeof row !== 'object' || !('id' in row) || typeof row.id !== 'string' || !row.id
      || !('method_id' in row) || typeof row.method_id !== 'string' || !row.method_id || payments.some(p => p.id === row.id)) throw badLedger();
    const method = row.method_id;
    payments.push({ id: row.id, methodId: method, name: method === methodId ? gateway.name : method,
      page: 'capture_mode' in row && (row.capture_mode === 'webview' || row.capture_mode === 'gateway'), ...paymentFacts(row, method) });
  }

  const { earlier, refunded, given } = await earlierRefunds(context, order, partQuantities);
  const remaining = order.totalMinor - refunded;
  if (totalMinor > remaining) throw new WooRefundBuildError('totalMinor', 'The refund exceeds the amount left on the order.');
  const badLines = () => new WooRefundBuildError('lines', `Select each item once and enter a ${partQuantities ? '' : 'whole '}quantity still available for refund.`);
  let priced;
  try { priced = priceRefund(order.lines, earlier, lines, undefined, { partQuantities }); } catch { throw badLines(); }
  if (priced.clamped.length || priced.priced.length !== lines.length) throw badLines();
  const gap = priced.totalMinor - totalMinor;
  if (gap !== 0 && !(gap > 0 && gap <= lines.length && totalMinor === remaining
    && refundableLines(order.lines, earlier, { partQuantities }).every(line =>
      line.refundableQuantity === (lines.find(item => item.orderLineId === line.orderLineId)?.quantity ?? 0)))) {
    throw new WooRefundBuildError('totalMinor', 'The refund amount does not match the selected items.');
  }

  const digits = minorUnitDigits(currency);
  const line_items = priced.priced.map(({ orderLineId, quantity, netMinor, taxMinor }) => {
    const line = raw.line_items.find((item: { id: number }) => String(item?.id) === orderLineId);
    const sold = order.lines.find(({ id }) => id === orderLineId);
    if (!sold || !Number.isSafeInteger(line?.id) || line.id <= 0) throw badLines();
    const refund_tax = refundTax(line.taxes, taxMinor, digits); // Also checks that taxes is a list or absent.
    // Quantity alone does not limit the money: the store can give back an amount without a quantity, or cut a part quantity.
    // An earlier refund's amounts may have been rounded by another till or the store admin, net and each tax on its own,
    // so each may be one minor unit from our share.
    // A line that adds no money is not limited.
    const back = given.get(orderLineId) ?? { minor: 0, counted: 0 };
    const soldMinor = sold.totalMinor + sold.taxMinor; // totalMinor is without tax.
    if (netMinor + taxMinor > 0 && soldMinor >= 0 && back.minor + netMinor + taxMinor > soldMinor + back.counted * (1 + (line.taxes ?? []).length)) {
      const name = line.name ? `"${line.name}"` : 'this item';
      const left = soldMinor - back.minor; // Without the allowance for rounding.
      throw new WooRefundBuildError('lines', left > 0
        ? `The store has already refunded part of the money for ${name}. ${wooDecimal(left, digits)} ${currency} is left for it. Refund the rest in your store.`
        : `The store has already refunded all the money for ${name}.`);
    }
    return { id: line.id, quantity, refund_total: wooDecimal(netMinor, digits), refund_tax };
  });
  const meta_data = [{ key: '_wcpos_register', value: payload.registerId }, { key: '_wcpos_session', value: payload.sessionId }]
    .filter(entry => UUID.test(entry.value));
  const wire: WooRefundData = { format: 'woo-refund-1', orderId, currency, totalMinor, payments, gateway,
    knownRefundIds: order.refunds.map(refund => refund.id), ...(Number.isFinite(storeTime) ? { storeTime } : {}), body: {
    amount: wooDecimal(totalMinor, digits), reason, refund_destination: destination, api_refund: destination === 'original_method',
    api_restock: restock, line_items, meta_data,
  } };
  return wire as unknown as OrderRefundWire;
}
