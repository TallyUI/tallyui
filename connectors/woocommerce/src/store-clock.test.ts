// The store's own time from the `Date` header of its answer, for the clock check when a register is opened (#3570 (i)).
import type { SyncContext } from '@tallyui/core';
import { expect, it, vi } from 'vitest';
import { wooStoreClock } from './store-clock';
import { createWooCommerceConnector } from './index';

const date = 'Wed, 30 Dec 2026 15:30:00 GMT';
const context = (fetch: typeof globalThis.fetch): SyncContext => ({
  connectorId: 'woocommerce', baseUrl: 'https://woo.test/wp-json/wcpos/v2', headers: { 'X-WCPOS': '1' }, signal: new AbortController().signal, fetch,
});
const answering = (headers: Record<string, string>, status = 200) =>
  vi.fn<typeof globalThis.fetch>(async () => new Response('{}', { status, headers }));

it('WSC1 gives the time of the answer, and does not say the store refuses a time too far ahead', async () => {
  const fetch = answering({ Date: date }), ctx = context(fetch);
  expect(await wooStoreClock(ctx)).toStrictEqual({ at: '2026-12-30T15:30:00.000Z' });
  expect(fetch).toHaveBeenCalledExactlyOnceWith('https://woo.test/wp-json/wcpos/v2/status', { method: 'GET', headers: ctx.headers, signal: ctx.signal });
});

it.each<[string, Record<string, string>, number?]>([
  ['WSC2 an answer whose time the browser may not read', {}],
  ['WSC3 a time that is no time', { Date: 'soon' }],
  ['WSC4 rejected credentials', { Date: date }, 401],
  ['WSC5 an older plugin without the route', { Date: date }, 404],
  ['WSC6 a store error', { Date: date }, 500],
])('%s gives no time and does not throw', async (_name, headers, status) => {
  expect(await wooStoreClock(context(answering(headers, status)))).toBeUndefined();
});

it('WSC7 a store that cannot be reached gives no time and does not throw', async () => {
  expect(await wooStoreClock(context(vi.fn(async () => { throw new TypeError('Failed to fetch'); })))).toBeUndefined();
});

it('WSC8 is wired into the connector', () => {
  expect(createWooCommerceConnector().storeClock).toBe(wooStoreClock);
});
