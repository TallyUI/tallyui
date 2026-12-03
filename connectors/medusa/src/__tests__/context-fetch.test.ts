import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { SyncContext } from '@tallyui/core';

import { adminGet } from '../admin-get';
import { createMedusaOrders } from '../orders';
import { storeGet } from '../pricing/calculated';
import { medusaStoreSettings } from '../store-settings';
import { medusaProductSync } from '../sync/products';

// One body every endpoint below can read: empty lists, one product for fetchByIds.
const body = { products: [], orders: [], count: 0, product: { id: 'p1' } };
const answer = async () => new Response(JSON.stringify(body));
const ctx = (fetch?: typeof globalThis.fetch): SyncContext => ({ connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: {}, ...(fetch ? { fetch } : {}) });

let global: MockInstance<typeof globalThis.fetch>;
beforeEach(() => {
  global = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('global fetch used'); });
});
afterEach(() => vi.restoreAllMocks());

const cases: Array<[string, (context: SyncContext) => Promise<unknown>, string]> = [
  ['admin-get.ts adminGet', (c) => adminGet('/admin/stores', c), '/admin/stores'],
  ['orders.ts ordersRequest (listOrders)', (c) => createMedusaOrders().listOrders(c, {}), '/admin/orders'],
  ['pricing/calculated.ts storeGet', (c) => storeGet('/store/products', c), '/store/products'],
  // No region in the answer, so it stops at choice_required after the first four requests.
  ['store-settings.ts get (medusaStoreSettings)', (c) => expect(medusaStoreSettings(c)).rejects.toThrow('choose'), '/admin/stores'],
  ['sync/products.ts fetchAllIds', (c) => medusaProductSync.fetchAllIds(c), '/admin/products'],
  ['sync/products.ts fetchByIds', (c) => medusaProductSync.fetchByIds(['p1'], c), '/admin/products/p1'],
  ['sync/products.ts fetchModifiedAfter', (c) => medusaProductSync.fetchModifiedAfter!('2026-01-01T00:00:00Z', c), '/admin/products'],
];

describe('medusa requests go through context.fetch', () => {
  it.each(cases)('%s', async (_name, run, path) => {
    const fetch = vi.fn<typeof globalThis.fetch>(answer);
    await run(ctx(fetch));
    expect(fetch).toHaveBeenCalled();
    expect(new URL(String(fetch.mock.calls[0]![0])).pathname).toBe(path);
    expect(global).not.toHaveBeenCalled();
  });

  it('admin-get.ts adminGet falls back to globalThis.fetch without context.fetch', async () => {
    global.mockImplementation(answer);
    await adminGet('/admin/stores', ctx());
    expect(global).toHaveBeenCalledTimes(1);
  });
});
