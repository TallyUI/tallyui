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

function mockQueries(list?: (options: { take: number; skip?: number; filter?: unknown }) => { items: { id: string }[]; totalItems: number }) {
  const queries: string[] = [];
  const products = { items: [product], totalItems: 1 };
  const productVariants = { items: [{ id: '2', updatedAt: product.updatedAt, productId: '1' }], totalItems: 1 };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    const { query, variables } = JSON.parse(init!.body as string);
    if (/query GetProducts?\(/.test(query)) queries.push(query);
    const page = list && query.includes('query GetProducts(') ? list(variables.options) : products;
    return new Response(JSON.stringify({ data: { product, products: page, productVariants } }));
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

it('selects custom fields in all three feeds of one connector pull', async () => {
  const connector = createVendureConnector({ barcodeField: 'barcode', customFields });
  const queries = mockQueries();
  connector.reconcile!.ids!.enqueue([{ id: '1', local: product }]);
  const checkpoint = { variants: { skip: 0, updatedAt: '' }, reconcile: { n: 0 } };
  await connector.replication!.products!.pull!.handler(checkpoint, 10, context);

  expect(queries).toHaveLength(3); // Product feed page, variant parent fetch, then queued reconcile refetch.
  queries.forEach(expectSelections);
});

it('selects custom fields when a shrinking product total restarts the page', async () => {
  const remaining = [product, { ...product, id: '2' }];
  const skips: number[] = [];
  const queries = mockQueries(({ skip = 0, take }) => {
    skips.push(skip);
    return { items: remaining.slice(skip, skip + take), totalItems: remaining.length };
  });
  const checkpoint = { skip: 1, updatedAt: '2025-12-31T00:00:00.000Z', passHighWater: product.updatedAt, passTotal: 3 };
  await createVendureProductReplication('barcode', 0, customFields).pull.handler(checkpoint, 1, context);

  expect(queries).toHaveLength(2); // Mid-pass page with a smaller total, then the restarted page.
  expect(skips).toEqual([1, 0]);
  queries.forEach(expectSelections);
});

it('selects custom fields in the recursive product pull after an empty page', async () => {
  const skips: Array<number | undefined> = [];
  const queries = mockQueries(({ skip }) => {
    skips.push(skip);
    return skip === 50 ? { items: [], totalItems: 0 } : { items: [product], totalItems: 1 };
  });
  const lowerBound = '2025-12-31T00:00:00.000Z';
  const checkpoint = { skip: 50, updatedAt: lowerBound, passHighWater: lowerBound, passTotal: 0 };
  await createVendureProductReplication('barcode', 2 * 3600e3, customFields).pull.handler(checkpoint, 2, context);

  expect(queries).toHaveLength(2); // Empty mid-pass page, then the recursive pull's first page.
  expect(skips).toEqual([50, 0]);
  queries.forEach(expectSelections);
});

it('selects custom fields on the product carrying a moved variant checkpoint', async () => {
  const options: unknown[] = [];
  const queries = mockQueries((request) => {
    options.push(request);
    return request.filter ? { items: [], totalItems: 0 } : { items: [{ ...product, id: '3', variants: [] }], totalItems: 1 };
  });
  await createVendureVariantFeedReplication('barcode', 0, undefined, customFields).pull.handler(undefined, 10, context);

  expect(queries).toHaveLength(2); // Missing variant parent, then one current product to carry the checkpoint.
  expect(options).toEqual([{ take: 1, filter: { id: { in: ['1'] } } }, { take: 1 }]);
  queries.forEach(expectSelections);
});

it('lists modified product ids and selects custom fields on the detail fetch', async () => {
  const queries = mockQueries(() => ({ items: [{ id: product.id, updatedAt: product.updatedAt }], totalItems: 1 }));
  const [doc] = await createVendureProductSync('barcode', customFields).fetchModifiedAfter!('2026-01-01T00:00:00Z', context);

  expect(queries).toHaveLength(2); // Modified-id listing, then the listed product's detail fetch.
  expect(queries[0]).toContain('query GetProducts(');
  expect(queries[0]).toMatch(/items\s*\{\s*id\s+updatedAt\s*\}/);
  expect(queries[1]).toContain('query GetProduct(');
  expectSelections(queries[1]);
  expect(doc.customFields).toEqual({ material: null });
  expect(doc.variants[0].customFields).toEqual({ barcode: '123', mpn: null });
});

it('declares product customFields (schema v4 onward)', () => {
  expect(vendureProductSchema.version).toBe(5);
  expect(vendureProductSchema.properties.customFields).toEqual({ type: 'object' });
});
