import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type SyncContext } from '@tallyui/core';
import { createWooCommerceConnector } from './index';
import { wooShippingMethods } from './shipping-methods';

const context: SyncContext = {
  connectorId: 'woocommerce', baseUrl: 'https://woo.test/wp-json/wcpos/v2',
  headers: { Authorization: 'Bearer methods-token', 'X-WCPOS': '1' }, signal: new AbortController().signal,
};
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock.mockReset());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('wooShippingMethods', () => {
  it('M1 requests the list once and returns only ids and labels in store order', async () => {
    fetchMock.mockResolvedValue(Response.json([
      { id: 'local_pickup', title: 'Local pickup', description: 'Collect in store', _links: {} },
      { id: 'flat_rate', title: 'Flat rate', description: 'Fixed price', _links: {} },
    ]));
    expect(await wooShippingMethods(context)).toEqual([
      { id: 'local_pickup', label: 'Local pickup' },
      { id: 'flat_rate', label: 'Flat rate' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://woo.test/wp-json/wcpos/v2/shipping_methods', {
      method: 'GET', headers: context.headers, signal: context.signal,
    });
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(context.signal);
  });

  it('M2 decodes HTML entities in titles', async () => {
    fetchMock.mockResolvedValue(Response.json([{ id: 'pickup', title: 'Pick &amp; go' }]));
    expect(await wooShippingMethods(context)).toEqual([{ id: 'pickup', label: 'Pick & go' }]);
  });

  it('M3 uses the id for missing, non-text and blank titles', async () => {
    fetchMock.mockResolvedValue(Response.json([
      { id: 'missing' }, { id: 'number', title: 7 }, { id: 'blank', title: '   ' },
    ]));
    expect(await wooShippingMethods(context)).toEqual([
      { id: 'missing', label: 'missing' }, { id: 'number', label: 'number' }, { id: 'blank', label: 'blank' },
    ]);
  });

  it('M4 drops invalid rows and ids over 64 characters but keeps 64', async () => {
    const limit = 'x'.repeat(64);
    fetchMock.mockResolvedValue(Response.json([
      { id: 'first', title: 'First' }, { title: 'No id' }, { id: '' }, { id: 7 }, null, 'junk',
      { id: limit, title: 'At limit' }, { id: 'x'.repeat(65) }, { id: 'last', title: 'Last' },
    ]));
    expect(await wooShippingMethods(context)).toEqual([
      { id: 'first', label: 'First' }, { id: limit, label: 'At limit' }, { id: 'last', label: 'Last' },
    ]);
  });

  it('M5 keeps the first title for a repeated id', async () => {
    fetchMock.mockResolvedValue(Response.json([{ id: 'post', title: 'First' }, { id: 'post', title: 'Second' }]));
    expect(await wooShippingMethods(context)).toEqual([{ id: 'post', label: 'First' }]);
  });

  it('M6 returns an empty list when the store has no methods', async () => {
    fetchMock.mockResolvedValue(Response.json([]));
    expect(await wooShippingMethods(context)).toEqual([]);
  });

  it('M7 returns an empty list on HTTP 404', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 404 }));
    expect(await wooShippingMethods(context)).toEqual([]);
  });

  it.each([401, 403])('M8 rejects HTTP %i with ConnectorUnauthorizedError', async (status) => {
    fetchMock.mockResolvedValue(new Response('', { status }));
    await expect(wooShippingMethods(context)).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
  });

  it('M9 rejects HTTP 500', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 500 }));
    await expect(wooShippingMethods(context)).rejects.toThrow('HTTP 500');
  });

  it('M9 rejects an object body', async () => {
    fetchMock.mockResolvedValue(Response.json({ methods: [] }));
    await expect(wooShippingMethods(context)).rejects.toThrow('unexpected response');
  });

  it('M9 rejects a failed fetch as a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    await expect(wooShippingMethods(context)).rejects.toMatchObject({ code: 'network' });
  });

  it('M10 uses context.fetch when provided', async () => {
    const customFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json([{ id: 'post', title: 'Post' }]));
    expect(await wooShippingMethods({ ...context, fetch: customFetch })).toEqual([{ id: 'post', label: 'Post' }]);
    expect(customFetch).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('M11 returns the list through createWooCommerceConnector', async () => {
    fetchMock.mockResolvedValue(Response.json([{ id: 'flat_rate', title: 'Flat rate' }]));
    expect(await createWooCommerceConnector().shippingMethods?.(context)).toEqual([{ id: 'flat_rate', label: 'Flat rate' }]);
  });
});
