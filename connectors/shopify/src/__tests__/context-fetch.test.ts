import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { SyncContext } from '@tallyui/core';

import { shopifyProductReplication } from '../replication/products';
import { shopifyProductSync } from '../sync/products';

// An empty product page with no Link header: every loop below ends after one request.
const answer = async () => new Response(JSON.stringify({ products: [] }));
const ctx = (fetch?: typeof globalThis.fetch): SyncContext => ({ connectorId: 'shopify', baseUrl: 'https://shop.test', headers: {}, ...(fetch ? { fetch } : {}) });

let global: MockInstance<typeof globalThis.fetch>;
beforeEach(() => {
  global = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('global fetch used'); });
});
afterEach(() => vi.restoreAllMocks());

const cases: Array<[string, (context: SyncContext) => Promise<unknown>]> = [
  ['replication/products.ts pull.handler', (c) => shopifyProductReplication.pull.handler(undefined, 10, c)],
  ['sync/products.ts fetchAllIds', (c) => shopifyProductSync.fetchAllIds(c)],
  ['sync/products.ts fetchByIds', (c) => shopifyProductSync.fetchByIds(['1'], c)],
  ['sync/products.ts fetchModifiedAfter', (c) => shopifyProductSync.fetchModifiedAfter!('2026-01-01T00:00:00Z', c)],
];

describe('shopify requests go through context.fetch', () => {
  it.each(cases)('%s', async (_name, run) => {
    const fetch = vi.fn<typeof globalThis.fetch>(answer);
    await run(ctx(fetch));
    expect(fetch).toHaveBeenCalled();
    expect(new URL(String(fetch.mock.calls[0]![0])).pathname).toBe('/admin/api/2024-01/products.json');
    expect(global).not.toHaveBeenCalled();
  });

  it('sync/products.ts fetchByIds falls back to globalThis.fetch without context.fetch', async () => {
    global.mockImplementation(answer);
    await shopifyProductSync.fetchByIds(['1'], ctx());
    expect(global).toHaveBeenCalledTimes(1);
  });
});
