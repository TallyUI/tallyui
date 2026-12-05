import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyncContext } from '@tallyui/core';
import { createVendureConnector, vendureProductSchema } from '../index';
import { createFetchByIds } from '../reconcile/ids';
import { createVendureProductSync } from '../sync/products';
import { createVendureProductReplication, PRODUCT_LIST_QUERY, type VendureCustomFieldNames } from './products';
import { createVendureVariantFeedReplication } from './variant-feed';

const context: SyncContext = { connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: {} };
const customFields = { product: ['material'], variant: ['mpn'] };
const product = {
  id: '1', updatedAt: '2026-01-01T00:00:00.000Z', customFields: { material: null },
  variants: [{ id: '2', customFields: { barcode: '123', mpn: null } }],
};

function mockQueries() {
  const queries: string[] = [];
  const products = { items: [product], totalItems: 1 };
  const productVariants = { items: [{ id: '2', updatedAt: product.updatedAt, productId: '1' }], totalItems: 1 };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    const { query } = JSON.parse(init!.body as string);
    if (/query GetProducts?\(/.test(query)) queries.push(query);
    return new Response(JSON.stringify({ data: { product, products, productVariants } }));
  });
  return queries;
}

const paths = [
  ['product-pull', async (barcode?: string, fields?: VendureCustomFieldNames) => (await createVendureProductReplication(barcode, 0, fields).pull.handler(undefined, 10, context)).documents],
  ['variant-pull', async (barcode?: string, fields?: VendureCustomFieldNames) => (await createVendureVariantFeedReplication(barcode, 0, undefined, fields).pull.handler(undefined, 10, context)).documents],
  ['sync', (barcode?: string, fields?: VendureCustomFieldNames) => createVendureProductSync(barcode, fields).fetchByIds(['1'], context)],
  ['reconcile', (barcode?: string, fields?: VendureCustomFieldNames) => createFetchByIds(barcode, fields)(['1'], context)],
] as const;

afterEach(() => vi.restoreAllMocks());

describe.each(paths)('%s', (name, read) => {
  it.each([undefined, 'barcode'])('preserves the query without lists (barcode: %s)', async (barcode) => {
    const queries = mockQueries();
    await read(barcode);
    expect(queries).toHaveLength(1);
    await expect(queries[0]).toMatchFileSnapshot(`./__snapshots__/custom-fields/${name}-${barcode ?? 'none'}.graphql`);
  });

  it('selects the declared fields and preserves their values, including nulls', async () => {
    const queries = mockQueries();
    const [doc] = await read('barcode', customFields);
    expect(queries).toHaveLength(1);
    expectSelections(queries[0]);
    expect(doc.customFields).toEqual({ material: null });
    expect(doc.variants[0].customFields).toEqual({ barcode: '123', mpn: null });
  });
});

function expectSelections(query: string) {
  expect(query).toContain('customFields { material }');
  expect(query).toContain('customFields { barcode mpn }');
}

it('selects duplicate variant fields only once, without a product block', () => {
  const query = PRODUCT_LIST_QUERY('barcode', { variant: ['barcode', 'mpn', 'mpn'] });
  expect(query).toContain('customFields { barcode mpn }');
  expect(query.match(/customFields/g)).toHaveLength(1);
});

it('passes the selections through connector sync and combined replication', async () => {
  const connector = createVendureConnector({ barcodeField: 'barcode', customFields });
  const queries = mockQueries();
  await connector.sync!.products!.fetchByIds(['1'], context);
  expect(queries).toHaveLength(1);
  expectSelections(queries[0]);

  queries.length = 0;
  await connector.replication!.products!.pull!.handler(undefined, 10, context);
  expect(queries.length).toBeGreaterThan(0);
  queries.forEach(expectSelections);
});

it('declares product customFields in schema v4', () => {
  expect(vendureProductSchema.version).toBe(4);
  expect(vendureProductSchema.properties.customFields).toEqual({ type: 'object' });
});
