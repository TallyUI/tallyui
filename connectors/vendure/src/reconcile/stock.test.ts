import { describe, it, expect, vi, afterEach } from 'vitest';
import type { SyncContext } from '@tallyui/core';

import { vendureStockReconcile } from './stock';
import { createVendureConnector } from '../index';

const context: SyncContext = { connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: { Authorization: 'Bearer t' } };

const level = (stockOnHand: number, stockAllocated = 0) => ({ stockLocationId: '1', stockOnHand, stockAllocated });
const page = (ids: string[], totalItems: number) => new Response(JSON.stringify({
  data: { productVariants: { items: ids.map((id) => ({ id, stockLevels: [level(Number(id))] })), totalItems } },
}));

describe('vendureStockReconcile', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is wired as reconcile.stock', () => {
    expect(createVendureConnector().reconcile?.stock).toBe(vendureStockReconcile);
  });

  it('pages 1,000 variants at a time by id until totalItems', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(page(['1', '2'], 2001))
      .mockResolvedValueOnce(page(['3'], 2001))
      .mockResolvedValueOnce(page(['4'], 2001));

    const pages = [];
    for await (const p of vendureStockReconcile.fetchPages(context)) pages.push(p);

    expect(pages).toHaveLength(3);
    expect(pages[0].get('2')).toEqual([level(2)]);
    expect(fetch).toHaveBeenCalledTimes(3);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://vendure.test/admin-api');
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer t');
    const bodies = fetch.mock.calls.map(([, i]) => JSON.parse(i!.body as string));
    expect(bodies[0].query).toContain('productVariants');
    expect(bodies.map((b) => b.variables.options)).toEqual([0, 1000, 2000].map((skip) => ({ take: 1000, skip, sort: { id: 'ASC' } })));
  });

  it('throws GraphQL errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ errors: [{ message: 'Forbidden' }] })));
    await expect(vendureStockReconcile.fetchPages(context)[Symbol.asyncIterator]().next()).rejects.toThrow('Vendure GraphQL error: Forbidden');
  });

  const doc = {
    id: 'p1',
    variants: [
      { id: 'v1', name: 'A', stockLevels: [level(5, 1)] },
      { id: 'v2', name: 'B', stockLevels: [level(3)] },
      { id: 'v3', name: 'C', stockLevels: [level(8)] },
    ],
  };

  describe('fetchForProducts', () => {
    const fetchForProducts = vendureStockReconcile.fetchForProducts!;
    const products = (...items: unknown[]) => new Response(JSON.stringify({ data: { products: { items } } }));

    it('V1: posts the selected product ids to the admin API with auth', async () => {
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(products());
      await fetchForProducts(['p1', 'p2'], context);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0];
      expect(url).toBe('https://vendure.test/admin-api');
      expect(init!.method).toBe('POST');
      expect(init!.headers).toMatchObject({ Authorization: 'Bearer t' });
      const body = JSON.parse(init!.body as string);
      expect(body.query).toContain('products(');
      expect(body.variables.options).toEqual({ take: 2, filter: { id: { in: ['p1', 'p2'] } } });
    });

    it('V2: returns the same map as a full page of the selected variants', async () => {
      const variants = doc.variants.map(({ id, stockLevels }) => ({ id, stockLevels }));
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(products({ variants: variants.slice(0, 2) }, { variants: variants.slice(2) }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ data: { productVariants: { items: variants, totalItems: 3 } } })));
      const stock = await fetchForProducts(['p1', 'p2'], context);
      const full = await vendureStockReconcile.fetchPages(context)[Symbol.asyncIterator]().next();
      expect(stock).toEqual(full.value);
    });

    it('V3: skips products with missing or empty variants and products Vendure omits', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(products({}, { variants: [] }));
      expect(await fetchForProducts(['p1', 'p2', 'missing'], context)).toEqual(new Map());
    });

    const ids = Array.from({ length: 101 }, (_, i) => `p${i + 1}`);

    it('V4: splits 101 ids in order and merges both results', async () => {
      const [first, last] = doc.variants;
      const fetch = vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(products({ variants: [first] }))
        .mockResolvedValueOnce(products({ variants: [last] }));
      const stock = await fetchForProducts(ids, context);
      const options = fetch.mock.calls.map(([, init]) => JSON.parse(init!.body as string).variables.options);
      expect(options).toEqual([
        { take: 100, filter: { id: { in: ids.slice(0, 100) } } },
        { take: 1, filter: { id: { in: ['p101'] } } },
      ]);
      expect(stock).toEqual(new Map([[first.id, first.stockLevels], [last.id, last.stockLevels]]));
    });

    it('V5: returns an empty map without a request for an empty list', async () => {
      const fetch = vi.spyOn(globalThis, 'fetch');
      expect(await fetchForProducts([], context)).toEqual(new Map());
      expect(fetch).not.toHaveBeenCalled();
    });

    it('V6: rejects when the second request returns a GraphQL error', async () => {
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(products({ variants: doc.variants }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ errors: [{ message: 'Forbidden' }] })));
      await expect(fetchForProducts(ids, context)).rejects.toThrow('Vendure GraphQL error: Forbidden');
    });

    it('V7: overlays only the variant whose count changed', async () => {
      const stockLevels = [level(9)];
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(products({ variants: [
        doc.variants[0], { id: doc.variants[1].id, stockLevels }, doc.variants[2],
      ] }));
      const stock = await fetchForProducts([doc.id], context);
      expect(vendureStockReconcile.overlay(doc, stock)).toEqual({
        variants: [doc.variants[0], { ...doc.variants[1], stockLevels }, doc.variants[2]],
      });
    });
  });

  it('replaces only the changed variant stockLevels', () => {
    const stock = new Map<string, unknown>([['v1', [level(5, 1)]], ['v2', [level(3, 2)]]]);
    const overlay = vendureStockReconcile.overlay(doc, stock);
    expect(overlay).toEqual({ variants: [doc.variants[0], { ...doc.variants[1], stockLevels: [level(3, 2)] }, doc.variants[2]] });
    expect(overlay!.variants).not.toBe(doc.variants);
    expect(doc.variants[1].stockLevels).toEqual([level(3)]);
  });

  it('returns undefined when nothing differs, whatever the key order', () => {
    const stock = new Map<string, unknown>([
      ['v1', [{ stockAllocated: 1, stockOnHand: 5, stockLocationId: '1' }]],
      ['v2', [level(3)]],
      ['other', [level(0)]],
    ]);
    expect(vendureStockReconcile.overlay(doc, stock)).toBeUndefined();
  });

  it('returns undefined for the same levels in a different order', () => {
    const second = { stockLocationId: '2', stockOnHand: 4, stockAllocated: 0 };
    const multi = { id: 'p2', variants: [{ id: 'v1', stockLevels: [level(5, 1), second] }] };
    expect(vendureStockReconcile.overlay(multi, new Map([['v1', [second, level(5, 1)]]]))).toBeUndefined();
  });
});
