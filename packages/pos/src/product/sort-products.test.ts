import { describe, expect, it, vi } from 'vitest';
import { medusaProductTraits } from '@tallyui/connector-medusa';
import { wooProductTraits } from '@tallyui/connector-woocommerce';
import { PRODUCT_SORT_FIELDS, productSortValue, sortProducts, type ProductSortValue } from './sort-products';

const doc = {
  id: 1, name: 'Item 2', sku: 'SKU-2', barcode: '12345', regular_price: '12.50',
  stock_quantity: 8, categories: [{ name: 'Coffee' }, { name: 'Equipment' }],
};

describe('productSortValue', () => {
  it('reads all six fields in the default column order', () => {
    expect(PRODUCT_SORT_FIELDS).toEqual(['name', 'sku', 'barcode', 'price', 'stock', 'category']);
    expect(PRODUCT_SORT_FIELDS.map((field) => productSortValue(doc, field, wooProductTraits, { currency: 'USD' })))
      .toEqual(['Item 2', 'SKU-2', '12345', 1250, 8, 'Coffee, Equipment']);
  });

  it('O4 reads WooCommerce sales, UTC milliseconds and menu order', () => {
    const product = {
      total_sales: 38, menu_order: 5,
      date_created_gmt: '2026-12-26T19:05:33', date_modified_gmt: '2026-12-27T09:30:00',
    };
    expect(productSortValue(product, 'sales', wooProductTraits)).toBe(38);
    expect(productSortValue(product, 'created', wooProductTraits)).toBe(Date.UTC(2026, 11, 26, 19, 5, 33));
    expect(productSortValue(product, 'modified', wooProductTraits)).toBe(Date.UTC(2026, 11, 27, 9, 30));
    expect(productSortValue(product, 'menuOrder', wooProductTraits)).toBe(5);
    expect(productSortValue({ total_sales: 0 }, 'sales', wooProductTraits)).toBe(0);
    expect(productSortValue({ menu_order: 0 }, 'menuOrder', wooProductTraits)).toBe(0);
    expect(productSortValue({ menu_order: -1 }, 'menuOrder', wooProductTraits)).toBe(-1);
    for (const date of [null, '', undefined, 'unreadable']) {
      const item = date === undefined ? {} : { date_created_gmt: date, date_modified_gmt: date };
      expect(productSortValue(item, 'created', wooProductTraits)).toBeUndefined();
      expect(productSortValue(item, 'modified', wooProductTraits)).toBeUndefined();
    }
  });

  it('O5 returns undefined and keeps input order without the four traits', () => {
    const docs = [{ id: 'b', title: 'B' }, { id: 'a', title: 'A' }];
    for (const field of ['sales', 'created', 'modified', 'menuOrder']) {
      expect(productSortValue(docs[0], field, medusaProductTraits)).toBeUndefined();
      expect(sortProducts(docs, { field, dir: 'asc' }, (item, key) => productSortValue(item, key, medusaProductTraits)))
        .toEqual(docs);
    }
  });

  it('uses the lowest resolved variant price for a variable product', () => {
    const variable = { ...doc, type: 'variable', variation_docs: [
      { id: 11, status: 'publish', regular_price: '20.00' },
      { id: 12, status: 'publish', regular_price: '18.00', sale_price: '10.00', on_sale: true },
    ] };
    expect(productSortValue(variable, 'price', wooProductTraits, { currency: 'USD' })).toBe(1000);
  });

  it('returns undefined for an unknown field and empty strings', () => {
    expect(productSortValue(doc, 'unknown', wooProductTraits)).toBeUndefined();
    expect(productSortValue({ ...doc, sku: '' }, 'sku', wooProductTraits)).toBeUndefined();
    expect(productSortValue({ ...doc, name: '' }, 'name', wooProductTraits)).toBeUndefined();
    expect(productSortValue({ ...doc, categories: [] }, 'category', wooProductTraits)).toBeUndefined();
  });
});

describe('sortProducts', () => {
  it.each(['desc', 'asc'] as const)('O6 sorts created %s with stable ties and missing dates last', (dir) => {
    const docs = [
      { id: 1 }, { id: 4, date_created_gmt: '2026-12-26T19:05:33' },
      { id: 2, date_created_gmt: '2026-12-27T09:30:00' }, { id: 3, date_created_gmt: '2026-12-26T19:05:33Z' },
    ];
    const result = sortProducts(docs, { field: 'created', dir }, (item, field) => productSortValue(item, field, wooProductTraits));
    expect(result.map((item) => item.id)).toEqual(dir === 'desc' ? [2, 4, 3, 1] : [4, 3, 2, 1]);
  });

  it('O7 sorts menu order ascending through negative, zero and positive values', () => {
    const docs = [{ menu_order: 2 }, { menu_order: 0 }, { menu_order: -1 }];
    const result = sortProducts(docs, { field: 'menuOrder', dir: 'asc' }, (item, field) => productSortValue(item, field, wooProductTraits));
    expect(result.map((item) => item.menu_order)).toEqual([-1, 0, 2]);
  });

  it.each(['asc', 'desc'] as const)('sorts strings %s naturally, ignoring case', (dir) => {
    const docs = [{ name: 'Item 10' }, { name: 'item 2' }, { name: 'Item 2' }, { name: 'Apple' }];
    const result = sortProducts(docs, { field: 'name', dir }, (item) => item.name);
    expect(result).toEqual(dir === 'asc' ? [docs[3], docs[1], docs[2], docs[0]] : [docs[0], docs[1], docs[2], docs[3]]);
    expect(result).not.toBe(docs);
    expect(docs.map((item) => item.name)).toEqual(['Item 10', 'item 2', 'Item 2', 'Apple']);
  });

  it.each(['asc', 'desc'] as const)('sorts numbers %s', (dir) => {
    expect(sortProducts([10, 2, 0], { field: 'price', dir }, (value) => value))
      .toEqual(dir === 'asc' ? [0, 2, 10] : [10, 2, 0]);
  });

  it.each(['asc', 'desc'] as const)('puts undefined and empty strings last for %s', (dir) => {
    const values: ProductSortValue[] = [undefined, 2, '', 1];
    expect(sortProducts(values, { field: 'value', dir }, (value) => value))
      .toEqual(dir === 'asc' ? [1, 2, undefined, ''] : [2, 1, undefined, '']);
  });

  it.each(['asc', 'desc'] as const)('puts non-finite numbers last in input order for %s', (dir) => {
    const values = [NaN, 2, Infinity, -Infinity, 1];
    expect(sortProducts(values, { field: 'value', dir }, (value) => value))
      .toEqual(dir === 'asc' ? [1, 2, NaN, Infinity, -Infinity] : [2, 1, NaN, Infinity, -Infinity]);
  });

  it.each(['asc', 'desc'] as const)('orders mixed types for %s', (dir) => {
    const values = ['1', 2, '10', 0];
    expect(sortProducts(values, { field: 'value', dir }, (value) => value))
      .toEqual(dir === 'asc' ? [0, 2, '1', '10'] : ['10', '1', 2, 0]);
  });

  it.each(['asc', 'desc'] as const)('keeps input order for ties for %s', (dir) => {
    const docs = [{ id: 3 }, { id: 1 }, { id: 2 }];
    expect(sortProducts(docs, { field: 'value', dir }, () => 5)).toEqual(docs);
  });

  it.each([null, undefined])('returns the original array with sort=%s', (sort) => {
    const docs = [doc];
    const valueOf = vi.fn();
    expect(sortProducts(docs, sort, valueOf)).toBe(docs);
    expect(valueOf).not.toHaveBeenCalled();
  });

  it('computes each value once, passing the sort field', () => {
    const docs = [{ name: 'C' }, { name: 'A' }, { name: 'B' }];
    const valueOf = vi.fn((item: typeof docs[number]) => item.name);
    sortProducts(docs, { field: 'name', dir: 'asc' }, valueOf);
    expect(valueOf.mock.calls).toEqual(docs.map((item) => [item, 'name']));
  });
});
