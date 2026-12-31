// The store's own time from GET /tally/v1/info, for the clock check when a register is opened (#3570 (i)).
import type { SyncContext } from '@tallyui/core';
import { expect, it, vi } from 'vitest';
import { vendureStoreClock } from './store-clock';

const at = '2026-12-30T15:30:00.250Z';
const context = (fetch: typeof globalThis.fetch): SyncContext =>
  ({ connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: { Authorization: 'Bearer t' }, signal: new AbortController().signal, fetch });
const answering = (body: unknown, status = 200) =>
  vi.fn<typeof globalThis.fetch>(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

it('VSC1 gives the time the store names, and says the store refuses a time too far ahead', async () => {
  const fetch = answering({ storeTime: at, contract: {} }), ctx = context(fetch);
  expect(await vendureStoreClock(ctx)).toStrictEqual({ at, refusesAhead: true });
  expect(fetch).toHaveBeenCalledExactlyOnceWith('https://vendure.test/tally/v1/info', { method: 'GET', cache: 'no-store', headers: ctx.headers, signal: ctx.signal });
});

it.each<[string, unknown, number?]>([
  ['VSC2 an older plugin that names no time', { contract: {} }],
  ['VSC3 a time that is no time', { storeTime: 'soon' }],
  ['VSC4 a time without its zone', { storeTime: '2026-12-30T15:30:00' }],
  ['VSC5 a number', { storeTime: 1798644600000 }],
  ['VSC6 a day that does not exist', { storeTime: '2026-02-30T15:30:00.000Z' }],
  ['VSC7 an answer that is not JSON', '<html>'],
  ['VSC8 an answer that is null', null],
  ['VSC9 no such route', { storeTime: at }, 404],
  ['VSC10 rejected credentials', { storeTime: at }, 401],
  ['VSC11 a refused user', { storeTime: at }, 403],
  ['VSC12 a store error', { storeTime: at }, 500],
])('%s gives no time and does not throw', async (_name, body, status) => {
  expect(await vendureStoreClock(context(answering(body, status)))).toBeUndefined();
});

it('VSC13 a store that cannot be reached gives no time and does not throw', async () => {
  expect(await vendureStoreClock(context(vi.fn(async () => { throw new TypeError('Failed to fetch'); })))).toBeUndefined();
});
