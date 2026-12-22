import { describe, it, expect, vi, afterEach } from 'vitest';
import type { SyncContext } from '@tallyui/core';

import { medusaStockReconcile } from './stock';
import { medusaAdminUserConnector, medusaConnector } from '../index';

const context: SyncContext = { connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: { Authorization: 'Bearer t' } };

const page = (ids: string[], count: number) => new Response(JSON.stringify({
  inventory_items: ids.map((id) => ({ id, location_levels: [{ stocked_quantity: 10, reserved_quantity: 1, location_id: 'sloc_1' }] })),
  count, offset: 0, limit: 1000,
}));

describe('medusaStockReconcile', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is wired as reconcile.stock on both connectors', () => {
    expect(medusaConnector.reconcile?.stock).toBe(medusaStockReconcile);
    expect(medusaAdminUserConnector.reconcile?.stock).toBe(medusaStockReconcile);
  });

  it('pages inventory items by offset in id order until count, with the narrow fields', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(page(['iitem_1', 'iitem_2'], 1500))
      .mockResolvedValueOnce(page(['iitem_3'], 1500));

    const pages = [];
    for await (const p of medusaStockReconcile.fetchPages(context)) pages.push(p);

    expect(pages).toHaveLength(2);
    expect(pages[0].get('iitem_2')).toEqual([{ stocked_quantity: 10, reserved_quantity: 1, location_id: 'sloc_1' }]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const urls = fetch.mock.calls.map(([url]) => new URL(url as string));
    expect(urls[0].pathname).toBe('/admin/inventory-items');
    expect(urls.map((u) => Object.fromEntries(u.searchParams))).toEqual([0, 1000].map((offset) => ({
      limit: '1000', offset: String(offset),
      fields: 'id,location_levels.stocked_quantity,location_levels.reserved_quantity,location_levels.location_id',
      order: 'id',
    })));
    expect((fetch.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe('Bearer t');
  });

  it('throws with the Medusa error message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 }));
    await expect(medusaStockReconcile.fetchPages(context)[Symbol.asyncIterator]().next()).rejects.toThrow('Medusa API error: 401: Unauthorized');
  });

  const item = (id: string, levels: Array<[number, number]>) => ({
    required_quantity: 1, variant_id: 'var_1', inventory_item_id: id,
    inventory: { id, location_levels: levels.map(([stocked_quantity, reserved_quantity]) => ({ stocked_quantity, reserved_quantity })) },
  });
  const doc = {
    id: 'prod_1',
    variants: [
      { id: 'var_1', inventory_items: [item('iitem_1', [[10, 1], [4, 0]])] },
      { id: 'var_2', inventory_items: [item('iitem_2', [[3, 0]])] },
    ],
  };
  const levels = (pairs: Array<[number, number]>) => pairs.map(([stocked_quantity, reserved_quantity]) => ({ stocked_quantity, reserved_quantity }));

  describe('fetchForProducts', () => {
    const fetchForProducts = medusaStockReconcile.fetchForProducts!;
    const products = (...rows: unknown[]) => new Response(JSON.stringify({ products: rows }));

    it('F1: requests just the selected products and inventory fields with auth', async () => {
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(products());
      await fetchForProducts(['prod_1', 'prod_2'], context);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [input, init] = fetch.mock.calls[0];
      const url = new URL(input as string);
      expect(url.pathname).toBe('/admin/products');
      expect(url.searchParams.getAll('id[]')).toEqual(['prod_1', 'prod_2']);
      expect(url.searchParams.get('limit')).toBe('2');
      expect(url.searchParams.get('fields')).toBe([
        'id', '+variants.inventory_items.inventory_item_id',
        '+variants.inventory_items.inventory.location_levels.stocked_quantity',
        '+variants.inventory_items.inventory.location_levels.reserved_quantity',
        '+variants.inventory_items.inventory.location_levels.location_id',
      ].join(','));
      expect(init!.headers).toMatchObject({ Authorization: 'Bearer t' });
    });

    it('F2: returns the same levels as a full page for every item in both variants, including a kit', async () => {
      const items = ['i1', 'i2', 'i3'].map((id, i) => ({
        inventory_item_id: id,
        inventory: { id, location_levels: [{ location_id: 'a', stocked_quantity: i, reserved_quantity: 1, extra: true }] },
      }));
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(products({ variants: [
          { inventory_items: items.slice(0, 2) }, { inventory_items: items.slice(2) },
        ] }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ inventory_items: items.map((i) => i.inventory), count: 3 })));
      const stock = await fetchForProducts(['p'], context);
      const full = await medusaStockReconcile.fetchPages(context)[Symbol.asyncIterator]().next();
      expect([...stock.keys()]).toEqual(['i1', 'i2', 'i3']);
      expect(stock).toEqual(full.value);
      expect(JSON.stringify([...stock])).toBe(JSON.stringify([...full.value]));
    });

    it('F3: skips missing items or inventory and uses empty levels for an empty inventory', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(products({}, { variants: [{}, { inventory_items: [
        { inventory_item_id: 'missing' }, { inventory: {} }, { inventory_item_id: 'empty', inventory: {} },
      ] }] }));
      expect(await fetchForProducts(['p', 'q'], context)).toEqual(new Map([['empty', []]]));
    });

    it('F4: splits 101 ids into 100 and 1 and merges the results', async () => {
      const ids = Array.from({ length: 101 }, (_, i) => `prod_${i}`);
      const fetch = vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(products(doc))
        .mockResolvedValueOnce(products({ variants: [{ inventory_items: [item('iitem_3', [[7, 2]])] }] }));
      const stock = await fetchForProducts(ids, context);
      const params = fetch.mock.calls.map(([url]) => new URL(url as string).searchParams);
      expect(params.map((p) => p.get('limit'))).toEqual(['100', '1']);
      expect(params.map((p) => p.getAll('id[]'))).toEqual([ids.slice(0, 100), ids.slice(100)]);
      expect([...stock.keys()]).toEqual(['iitem_1', 'iitem_2', 'iitem_3']);
    });

    it('F5: rejects with the Medusa message on a 401', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 }));
      await expect(fetchForProducts(['p'], context)).rejects.toThrow('Medusa API error: 401: Unauthorized');
    });

    it('F6: overlays the matching inventory item on the replicated product', async () => {
      const changed = { id: 'var_1', inventory_items: [item('iitem_1', [[7, 2]])] };
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(products({ id: doc.id, variants: [changed] }));
      const stock = await fetchForProducts([doc.id], context);
      expect(medusaStockReconcile.overlay(doc, stock)).toEqual({ variants: [changed, doc.variants[1]] });
    });
  });

  it('overlays an inventory item whose reserved quantity changed', () => {
    const stock = new Map<string, unknown>([['iitem_1', levels([[10, 2], [4, 0]])], ['iitem_2', levels([[3, 0]])]]);
    const overlay = medusaStockReconcile.overlay(doc, stock);
    expect(overlay).toEqual({
      variants: [{ id: 'var_1', inventory_items: [item('iitem_1', [[10, 2], [4, 0]])] }, doc.variants[1]],
    });
    expect(overlay!.variants[1]).toBe(doc.variants[1]);
    expect(doc.variants[0].inventory_items[0].inventory.location_levels[0].reserved_quantity).toBe(1);
  });

  it('returns undefined for identical quantities in a different order', () => {
    const stock = new Map<string, unknown>([['iitem_1', levels([[4, 0], [10, 1]])], ['iitem_other', levels([[0, 0]])]]);
    expect(medusaStockReconcile.overlay(doc, stock)).toBeUndefined();
  });

  it('LOC8: compares quantities per location and overlays missing location IDs', () => {
    const local = [
      { location_id: 'sloc_a', stocked_quantity: 5, reserved_quantity: 0 },
      { location_id: 'sloc_b', stocked_quantity: 2, reserved_quantity: 0 },
    ];
    const swapped = [{ ...local[0], stocked_quantity: 2 }, { ...local[1], stocked_quantity: 5 }];
    const product = (location_levels: { stocked_quantity: number; reserved_quantity: number; location_id?: string }[]) => ({
      variants: [{ inventory_items: [{ inventory_item_id: 'iitem_1', inventory: { location_levels } }] }],
    });
    const stock = new Map([['iitem_1', swapped]]);
    expect(medusaStockReconcile.overlay(product(local), stock)).toEqual(product(swapped));
    expect(medusaStockReconcile.overlay(product([...swapped].reverse()), stock)).toBeUndefined();
    expect(medusaStockReconcile.overlay(product(levels([[2, 0], [5, 0]])), stock)).toEqual(product(swapped));
  });
});
