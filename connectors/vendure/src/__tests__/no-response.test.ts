import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { neutralFailureClass, type SyncContext } from '@tallyui/core';

import { gql } from '../replication/products';
import { createVendureProductSync } from '../sync/products';

const ctx = (fetch?: typeof globalThis.fetch): SyncContext => ({ connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: {}, ...(fetch ? { fetch } : {}) });

let global: MockInstance<typeof globalThis.fetch>;
beforeEach(() => {
  global = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('global fetch used'); });
});
afterEach(() => vi.restoreAllMocks());

const cases: Array<[string, (context: SyncContext) => Promise<unknown>]> = [
  ['replication/products.ts gql', (c) => gql(c, 'query { products { totalItems } }')],
  ['sync/products.ts gql (fetchAllIds)', (c) => createVendureProductSync().fetchAllIds(c)],
];

describe('vendure fetch rejections', () => {
  it.each(cases)('%s tags a network failure as offline', async (_name, run) => {
    const cause = new TypeError('Failed to fetch');
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(cause);
    const error = await run(ctx(fetch)).then(
      () => expect.unreachable('Expected a rejection'),
      (reason: Error) => reason,
    );
    expect(error).toMatchObject({ name: 'NoResponseError', code: 'network' });
    expect(error.cause).toBe(cause);
    expect(neutralFailureClass(error)).toBe('offline');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(global).not.toHaveBeenCalled();
  });

  it.each(cases)('%s passes an abort through unchanged', async (_name, run) => {
    const abort = new DOMException('aborted', 'AbortError');
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(abort);
    await expect(run(ctx(fetch))).rejects.toBe(abort);
  });

  it.each(cases)('%s does not tag an HTTP 500 response', async (_name, run) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(JSON.stringify({}), { status: 500 }));
    await run(ctx(fetch)).catch((error: Error) => {
      expect(error.name).not.toBe('NoResponseError');
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(global).not.toHaveBeenCalled();
  });
});
