import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { SyncContext } from '@tallyui/core';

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

const cases: Array<[string, (context: SyncContext) => Promise<unknown>]> = [
  ['replication/products.ts gql', (c) => gql(c, 'query { products { totalItems } }')],
  ['session-probe.ts signedOut', (c) => expect(signedOut(c)).resolves.toBe(false)],
  ['sync/products.ts gql (fetchAllIds)', (c) => createVendureProductSync().fetchAllIds(c)],
];

describe('vendure requests go through context.fetch', () => {
  it.each(cases)('%s', async (_name, run) => {
    const fetch = vi.fn<typeof globalThis.fetch>(answer);
    await run(ctx(fetch));
    expect(fetch).toHaveBeenCalled();
    expect(new URL(String(fetch.mock.calls[0]![0])).pathname).toBe('/admin-api');
    expect(global).not.toHaveBeenCalled();
  });

  it('session-probe.ts signedOut falls back to globalThis.fetch without context.fetch', async () => {
    global.mockImplementation(answer);
    await expect(signedOut(ctx())).resolves.toBe(false);
    expect(global).toHaveBeenCalledTimes(1);
  });
});
