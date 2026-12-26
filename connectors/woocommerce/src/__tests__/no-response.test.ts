import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { neutralFailureClass, type SyncContext } from '@tallyui/core';
import { wooClosures } from '../closures';
import { wooApproveSession } from '../commands/register-transport';
import { wooPaymentMethods } from '../payment-methods';
import { wooReceiptTemplates } from '../receipt-templates';
import { wooCatalogueReconcile } from '../reconcile/catalogue';
import { wooFetchCouponsByIds } from '../reconcile/coupons';
import { wooFetchByIds } from '../reconcile/feed';
import { wooListRegisters, wooStoreCurrency } from '../registers';
import { wooProductReplication } from '../replication/products';
import { wooProductSync } from '../sync/products';
import stores from './fixtures/taxes-1.10.20/stores.json';
import taxes from './fixtures/taxes-1.10.20/taxes.json';
import classes from './fixtures/taxes-1.10.20/tax-classes.json';
import methods from './fixtures/payment-methods-2.0/payment-methods.json';

const BASE = 'https://woo.test/wp-json/wcpos/v2';
const MODIFIED = '2026-01-01T00:00:00';
const variable = {
  id: 10, type: 'variable', status: 'publish', variations: [11], date_modified_gmt: MODIFIED,
  meta_data: [{ key: '_woocommerce_pos_uuid', value: 'uuid-10' }],
};

async function store(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(input));
  const route = url.pathname.slice(new URL(BASE).pathname.length);
  const params = url.searchParams;
  switch (route) {
    case '/stores': return Response.json(stores);
    case '/status': return Response.json({ capabilities: ['order_create_v5'] });
    case '/site': return Response.json({ wcpos_version: '1.10.20' });
    case '/taxes/classes': return Response.json(classes);
    case '/taxes': return Response.json(params.get('page') === '1' ? taxes : []);
    case '/payment-methods': return Response.json(methods);
    case '/templates': return Response.json([]);
    case '/customers': return Response.json([]);
    case '/coupons': return Response.json([]);
    case '/registers': return Response.json([]);
    case '/closures/1': return Response.json({}, { status: 404 });
    case '/sessions/s1/status': return Response.json({});
    case '/variations': return Response.json({ documents: [{ parent_id: 10, payload: { id: 11, sku: 'v-11' } }] });
    case '/products':
      if (params.get('orderby') === 'modified') return Response.json([{ id: 10, date_modified_gmt: MODIFIED }]);
      if (params.get('orderby') === 'id' && params.has('offset')) return Response.json([variable], { headers: { 'X-WP-Total': '1' } });
      if (params.get('include') === '10') return Response.json([variable]);
      return Response.json([]);
    default: throw new Error(`Unexpected request: ${url}`);
  }
}

const baseContext = (): SyncContext => ({
  connectorId: 'woocommerce', baseUrl: BASE,
  headers: { Authorization: 'Bearer fetch-token', 'X-WCPOS': '1' }, signal: new AbortController().signal,
});

function failing(failAt: number, failure: { reject: Error } | { status: 500 }) {
  let request = 0;
  return vi.fn<typeof fetch>(async (input) => {
    if (request++ !== failAt) return store(input);
    if ('reject' in failure) throw failure.reject;
    return Response.json({}, { status: failure.status });
  });
}

const cases: Array<{ name: string; run: (context: SyncContext) => Promise<unknown>; failAt: number }> = [
  { name: 'wooClosures.get', run: (context) => wooClosures.get(context, '1'), failAt: 0 },
  { name: 'wooApproveSession', run: (context) => wooApproveSession(context, {
    sessionId: 's1', credentials: { username: 'approver', password: 'test' }, counted: {}, currency: 'USD',
  }), failAt: 0 },
  { name: 'wooPaymentMethods', run: wooPaymentMethods, failAt: 0 },
  { name: 'wooReceiptTemplates', run: (context) => wooReceiptTemplates(context), failAt: 0 },
  { name: 'wooCatalogueReconcile.confirmGone', run: (context) => wooCatalogueReconcile({ enqueue: vi.fn() }).confirmGone([{ id: 1, uuid: 'u1' }], context), failAt: 0 },
  { name: 'wooFetchCouponsByIds', run: (context) => wooFetchCouponsByIds([{ key: '1', remote: 1 }], context), failAt: 0 },
  { name: 'wooFetchByIds', run: (context) => wooFetchByIds([{ key: '1', remote: 1 }], context), failAt: 0 },
  { name: 'wooFetchByIds variations', run: (context) => wooFetchByIds([{ key: '10', remote: 10 }], context), failAt: 1 },
  { name: 'wooStoreCurrency', run: wooStoreCurrency, failAt: 0 },
  { name: 'wooListRegisters', run: wooListRegisters, failAt: 0 },
  { name: 'product pull mark', run: (context) => wooProductReplication.pull.handler(undefined, 10, context), failAt: 0 },
  { name: 'product pull page', run: (context) => wooProductReplication.pull.handler(undefined, 10, context), failAt: 1 },
  { name: 'product pull variations', run: (context) => wooProductReplication.pull.handler(undefined, 10, context), failAt: 2 },
  { name: 'wooProductSync.fetchAllIds', run: (context) => wooProductSync.fetchAllIds(context), failAt: 0 },
  { name: 'wooProductSync.fetchByIds', run: (context) => wooProductSync.fetchByIds(['1'], context), failAt: 0 },
  { name: 'wooProductSync.fetchModifiedAfter', run: (context) => wooProductSync.fetchModifiedAfter!(MODIFIED, context), failAt: 0 },
];

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('globalThis.fetch must not be called'); });
});

afterEach(() => { vi.restoreAllMocks(); });

describe('WooCommerce fetch failures', () => {
  it.each(cases)('$name tags a network rejection as offline', async ({ run, failAt }) => {
    const cause = new TypeError('Failed to fetch');
    const context = { ...baseContext(), fetch: failing(failAt, { reject: cause }) };
    const error = await run(context).then(() => expect.fail('Expected a rejection'), (reason: Error) => reason);
    expect(error).toMatchObject({ name: 'NoResponseError', code: 'network' });
    expect(error.cause).toBe(cause);
    expect(neutralFailureClass(error)).toBe('offline');
    expect(context.fetch).toHaveBeenCalledTimes(failAt + 1);
  });

  it.each(cases)('$name passes an abort through unchanged', async ({ run, failAt }) => {
    const abort = new DOMException('aborted', 'AbortError');
    const context = { ...baseContext(), fetch: failing(failAt, { reject: abort }) };
    await expect(run(context)).rejects.toBe(abort);
  });

  it.each(cases)('$name does not tag an HTTP 500 response', async ({ run, failAt }) => {
    const context = { ...baseContext(), fetch: failing(failAt, { status: 500 }) };
    await run(context).catch((error: Error) => { expect(error.name).not.toBe('NoResponseError'); });
  });
});
