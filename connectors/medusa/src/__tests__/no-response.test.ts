import { describe, expect, it, vi } from 'vitest';
import { neutralFailureClass, type SyncContext } from '@tallyui/core';

import { adminGet } from '../admin-get';
import { medusaOrderEdit } from '../order-edit';
import { storeGet } from '../pricing/calculated';
import { medusaStoreSettings } from '../store-settings';
import { medusaProductSync } from '../sync/products';

const ctx = (fetch?: typeof globalThis.fetch): SyncContext => ({ connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: {}, ...(fetch ? { fetch } : {}) });

const cases: Array<[string, (context: SyncContext) => Promise<unknown>]> = [
  ['admin-get.ts adminGet', (c) => adminGet('/admin/stores', c)],
  ['order-edit.ts request', (c) => medusaOrderEdit.read(c, 'o1')],
  ['pricing/calculated.ts storeGet', (c) => storeGet('/store/products', c)],
  ['store-settings.ts get', (c) => medusaStoreSettings(c)],
  ['sync/products.ts fetchAllIds', (c) => medusaProductSync.fetchAllIds(c)],
  ['sync/products.ts fetchByIds', (c) => medusaProductSync.fetchByIds(['p1'], c)],
  ['sync/products.ts fetchModifiedAfter', (c) => medusaProductSync.fetchModifiedAfter!('2026-01-01T00:00:00Z', c)],
];

describe('Medusa fetch rejections', () => {
  it.each(cases)('%s tags a network failure as offline', async (_name, run) => {
    const cause = new TypeError('Failed to fetch');
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(cause);
    const error = await run(ctx(fetch)).then(() => expect.unreachable('Expected a rejection'), (reason: Error) => reason);
    expect(error).toMatchObject({ name: 'NoResponseError', code: 'network' });
    expect(error.cause).toBe(cause);
    expect(neutralFailureClass(error)).toBe('offline');
  });

  it.each(cases)('%s passes an abort through unchanged', async (_name, run) => {
    const abort = new DOMException('aborted', 'AbortError');
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(abort);
    await expect(run(ctx(fetch))).rejects.toBe(abort);
  });

  it.each(cases)('%s does not tag an HTTP 500 response', async (_name, run) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}, { status: 500 }));
    await expect(run(ctx(fetch))).rejects.not.toHaveProperty('name', 'NoResponseError');
  });
});
