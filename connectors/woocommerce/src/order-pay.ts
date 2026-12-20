import { noResponse, type OrderPay, type OrderPayPage, type OrderPayRefusal } from '@tallyui/core';
import { wooMinorFromDecimal } from './commands/transport';
import { attemptBlock } from './order-edit';
import { blankPaidDate, paymentLedger } from './orders';
import { wooPaymentMethods } from './payment-methods';
import { wooPluginSupportsOrderPay } from './store-settings';
import { throwIfUnauthorized } from './unauthorized';

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const unreadable = () => new Error('connector-woocommerce: order pay read failed (unreadable answer)');

function orderPayPage(href: string): OrderPayPage {
  const { origin } = new URL(href);
  const describe = () => `[order pay page ${origin}]`;
  function withToken(token: string): string {
    if (typeof token !== 'string' || token.length === 0) throw new TypeError('order pay: token must be a non-empty string');
    const url = new URL(href);
    url.searchParams.delete('token');
    url.searchParams.delete('wcpos_jwt');
    url.searchParams.set('wcpos_jwt', token);
    return url.toString();
  }
  return Object.freeze(Object.defineProperties({ origin, withToken }, {
    withToken: { enumerable: false },
    toJSON: { value: () => ({ origin }) },
    toString: { value: describe },
    [Symbol.for('nodejs.util.inspect.custom')]: { value: describe },
  }));
}

/** Reads the WCPOS order-pay page for a whole POS payment, without exposing its order key. */
export const wooOrderPay: OrderPay = {
  async read(context, orderId) {
    if (!/^[1-9]\d*$/.test(orderId)) return { status: 'refused', orderId, reason: 'not_found' };
    const get = async (resource: 'site' | 'orders'): Promise<unknown> => {
      const path = resource === 'site' ? 'site' : `orders?include=${orderId}&per_page=1`;
      const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/${path}`, {
        method: 'GET', headers: context.headers, signal: context.signal,
      }).catch(noResponse);
      throwIfUnauthorized(response, resource);
      if (!response.ok) throw new Error(`connector-woocommerce: order pay read failed (HTTP ${response.status})`);
      return response.json().catch(() => { throw unreadable(); });
    };
    const [site, orders] = await Promise.all([get('site'), get('orders')]);
    if (!isRow(site) || !Array.isArray(orders)) throw unreadable();
    if (!wooPluginSupportsOrderPay(site.wcpos_version)) return { status: 'refused', orderId, reason: 'unsupported' };
    const row = orders.find((entry): entry is Row => isRow(entry) && String(entry.id) === orderId);
    if (!row) return { status: 'refused', orderId, reason: 'not_found' };

    const status = typeof row.status === 'string' ? row.status.replace(/^wc-/, '') : '';
    const refuse = (reason: OrderPayRefusal) => ({ status: 'refused' as const, orderId, reason, orderStatus: status });
    if (status === 'processing' || status === 'completed' || !blankPaidDate(row.date_paid) || !blankPaidDate(row.date_paid_gmt)) {
      return refuse('paid');
    }
    if (!['pending', 'failed', 'pos-open', 'pos-partial'].includes(status)) return refuse('not_payable');
    if (typeof row.total !== 'string' || typeof row.currency !== 'string') throw unreadable();
    const currency = row.currency.toUpperCase();
    const totalMinor = wooMinorFromDecimal(row.total, currency);
    if (totalMinor === undefined) throw unreadable();
    if (totalMinor <= 0) return refuse('nothing_due');

    const meta = Array.isArray(row.meta_data) ? row.meta_data.filter(isRow) : [];
    if (row.created_via !== 'woocommerce-pos' && !meta.some((entry) => entry.key === '_pos' && entry.value === '1')) {
      return refuse('not_pos_order');
    }
    // paymentLedger reads only the first entry. A second ledger could hide a live payment.
    if (meta.filter((entry) => entry.key === '_wcpos_payments').length > 1) return refuse('ledger_unreadable');
    const ledger = paymentLedger(row.meta_data);
    if (ledger.present && ledger.payments === null) return refuse('ledger_unreadable');
    const payments = ledger.payments ?? [];
    const attempt = attemptBlock(row);
    if (attempt === 'unreadable' || !payments.every((payment): payment is { status: string } =>
      isRow(payment) && typeof payment.status === 'string' && ['failed', 'voided', 'pending', 'authorized', 'captured'].includes(payment.status))) {
      return refuse('ledger_unreadable');
    }
    if (attempt === 'in_motion' || payments.some((payment) => payment.status === 'pending' || payment.status === 'authorized')) {
      return refuse('payment_in_motion');
    }
    if (payments.some((payment) => payment.status === 'captured')) return refuse('till_payment');

    const href = [row.links, row._links].map((links) => {
      const first = isRow(links) && Array.isArray(links.payment) ? links.payment[0] : undefined;
      return isRow(first) ? first.href : undefined;
    }).find((value): value is string => typeof value === 'string' && value.length > 0);
    if (!href) return refuse('no_link');
    let link: URL;
    try { link = new URL(href); } catch { return refuse('no_link'); }
    if (link.protocol !== 'https:' && !(link.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(link.hostname))) {
      return refuse('insecure_link');
    }
    const store = new URL(context.baseUrl);
    if (link.username || link.password || link.hostname.replace(/^www\./, '') !== store.hostname.replace(/^www\./, '')
      || link.port !== store.port || (link.protocol !== store.protocol && !(store.protocol === 'http:' && link.protocol === 'https:'))) {
      return refuse('foreign_link');
    }

    const methods = (await wooPaymentMethods(context)).filter((m) => m.capture.mode === 'webview' && m.id !== 'pos_cash' && m.id !== 'pos_card');
    if (!methods.length) return refuse('no_methods');
    return { status: 'payable', orderId, page: orderPayPage(href), totalMinor, currency, methods };
  },
};
