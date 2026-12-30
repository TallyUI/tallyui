import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { SyncContext } from '@tallyui/core';

import { createVendureConnector } from '../index';
import { gql } from '../replication/products';
import { signedOut } from '../session-probe';
import { createVendureProductSync } from '../sync/products';

// One GraphQL answer every query below can read: an empty product list and a signed-in administrator.
const body = { data: { products: { items: [], totalItems: 0 }, activeAdministrator: { id: '1' } } };
const answer = async () => new Response(JSON.stringify(body));
const ctx = (fetch?: typeof globalThis.fetch): SyncContext => ({ connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: {}, ...(fetch ? { fetch } : {}) });

let global: MockInstance<typeof globalThis.fetch>;
beforeEach(() => {
  global = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('global fetch used'); });
});
afterEach(() => vi.restoreAllMocks());

const cases: Array<[string, (context: SyncContext) => Promise<unknown>, string]> = [
  ['replication/products.ts gql', (c) => gql(c, 'query { products { totalItems } }'), '/admin-api'],
  ['session-probe.ts signedOut', (c) => expect(signedOut(c)).resolves.toBe(false), '/admin-api'],
  ['sync/products.ts gql (fetchAllIds)', (c) => createVendureProductSync().fetchAllIds(c), '/admin-api'],
  ['connector capabilities', (c) => createVendureConnector().capabilities!(c), '/tally/v1/info'],
  ['connector store clock', (c) => createVendureConnector().storeClock!(c), '/tally/v1/info'],
];

describe('vendure requests go through context.fetch', () => {
  it.each(cases)('%s', async (_name, run, path) => {
    const fetch = vi.fn<typeof globalThis.fetch>(answer);
    await run(ctx(fetch));
    expect(fetch).toHaveBeenCalled();
    expect(new URL(String(fetch.mock.calls[0]![0])).pathname).toBe(path);
    expect(global).not.toHaveBeenCalled();
  });

  it('connector capabilities 401 probe', async () => {
    // /tally/v1/info refuses with 401; the sign-out probe then finds nobody signed in.
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => new URL(String(url)).pathname === '/tally/v1/info'
      ? new Response(null, { status: 401 })
      : new Response(JSON.stringify({ data: { activeAdministrator: null } })));
    await expect(createVendureConnector().capabilities!(ctx(fetch))).rejects.toThrow();
    expect(fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/tally/v1/info', '/admin-api']);
    expect(global).not.toHaveBeenCalled();
  });

  it('session-probe.ts signedOut falls back to globalThis.fetch without context.fetch', async () => {
    global.mockImplementation(answer);
    await expect(signedOut(ctx())).resolves.toBe(false);
    expect(global).toHaveBeenCalledTimes(1);
  });
});
