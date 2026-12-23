import { expect, it } from 'vitest';
import { createMedusaAdminUserConnector } from '@tallyui/connector-medusa';
import { describeProductEditConformance, type ProductEditHarness } from './conformance';

const CATEGORIES = ['cat_a', 'cat_b', 'cat_c'].map(id => ({ id, name: id, handle: id, parent_category_id: null }));
const STATUSES = ['draft', 'proposed', 'published', 'rejected'];
const refuse = (status: number, message: string) => Response.json({ message }, { status });

const harness = (mode: 'hash' | 'id') => ({
  setup(field, value) {
    const onProduct = field === 'name' || field === 'status' || field === 'categories';
    const target = { productId: 'prod', ...(onProduct ? {} : { variantId: 'variant' }) };
    const sale = { id: 'p_sale', currency_code: 'usd', amount: 8, rules: {}, min_quantity: null, max_quantity: null };
    let defaults = [{ id: 'p_base', currency_code: 'usd', rules: {}, min_quantity: null, max_quantity: null,
      amount: field === 'basePrice' ? Number(value) / 100 : 15 }, { ...sale, id: 'p_eur', currency_code: 'eur', amount: 10 }];
    const codes: Record<string, unknown> = { barcode: null, sku: null, ...(field === 'barcode' || field === 'sku' ? { [field]: value } : {}) };
    const held: Record<string, unknown> = { name: 'Shirt', status: 'draft', categories: ['cat_a'], ...(onProduct ? { [field]: value } : {}) };
    let writes = 0;
    const product = () => Response.json({ product: { id: target.productId, variants: [{ id: 'variant', ...codes, prices: [...defaults, sale] }] } });
    // Medusa answers categories only when `fields` asks for them.
    const productFields = (url: URL) => url.searchParams.get('fields') === 'id,title,status,categories.id,categories.name'
      ? Response.json({ product: { id: target.productId, title: held.name, status: held.status,
        categories: CATEGORIES.filter(({ id }) => (held.categories as string[]).includes(id)).map(({ id, name }) => ({ id, name })) } }) : product();
    const send: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === 'GET') {
        if (url.pathname === '/admin/products/prod') return productFields(url);
        if (url.pathname === '/admin/product-categories') return Response.json({ product_categories: CATEGORIES, count: CATEGORIES.length, offset: 0, limit: 100 });
        if (url.pathname === '/admin/price-lists') return Response.json({ price_lists: [{ id: 'list', prices: [{ id: sale.id }] }], count: 1 });
        if (url.pathname === '/admin/price-preferences') return Response.json({ price_preferences: [{ attribute: 'currency_code', value: 'usd', is_tax_inclusive: false }] });
      }
      if (init?.method === 'POST' && url.pathname === '/admin/products/prod') {
        writes++;
        const body = JSON.parse(String(init.body));
        if (Object.keys(body).some(key => !['title', 'status', 'categories'].includes(key))) return refuse(400, 'Unrecognized fields');
        if ('status' in body && !STATUSES.includes(body.status)) return refuse(400, 'Invalid status');
        if ('categories' in body) {
          const ids: unknown[] = body.categories.map((entry: { id?: unknown } | null) => entry?.id);
          if (ids.some(id => typeof id !== 'string')) return refuse(400, 'Invalid categories');
          if (!ids.every(id => CATEGORIES.some(category => category.id === id))) return refuse(404, 'Unknown category');
          held.categories = ids;
        }
        if ('title' in body) held.name = body.title;
        if ('status' in body) held.status = body.status;
        return productFields(url);
      }
      if (init?.method === 'POST' && url.pathname === '/admin/products/prod/variants/variant') {
        writes++;
        const body = JSON.parse(String(init.body));
        if (Object.keys(body).some(key => !['barcode', 'sku', 'prices'].includes(key))) return refuse(400, 'Unrecognized fields');
        if ('barcode' in body || 'sku' in body) {
          Object.assign(codes, body);
          return product();
        }
        const { prices }: { prices: { id: string; amount?: number; currency_code?: string; min_quantity?: number | null; max_quantity?: number | null }[] } = body;
        const unique = new Map(prices.map(price => [mode === 'id' ? price.id :
          `${price.currency_code?.toLowerCase()}|${price.min_quantity ?? ''}|${price.max_quantity ?? ''}`, price]));
        defaults = [...unique.values()].map(({ id, amount }) => {
          const price = defaults.find(entry => entry.id === id);
          if (!price) throw new Error(`Not a default price id: ${id}`);
          return amount === undefined ? price : { ...price, amount };
        });
        return product();
      }
      throw new Error(`Unexpected ${init?.method} ${url.pathname}`);
    };
    return {
      edit: createMedusaAdminUserConnector().productEdit!, target,
      context: { connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: {}, pricingContext: { region_id: 'reg', currency_code: 'usd' }, fetch: send },
      stored: () => onProduct ? held[field] : field in codes ? codes[field] : Math.round(defaults.find(price => price.id === 'p_base')!.amount * 100), writes: () => writes,
      eur: () => defaults.find(price => price.id === 'p_eur'),
      changeBehindTheTill(next) {
        if (onProduct) held[field] = next;
        else if (field in codes) codes[field] = next;
        else defaults.find(price => price.id === 'p_base')!.amount = Number(next) / 100;
      },
    };
  },
} satisfies ProductEditHarness);

const change = { field: 'basePrice', from: 1500, to: 1250, basis: { currency: 'USD', taxInclusive: false } } as const;
for (const mode of ['hash', 'id'] as const) {
  const name = mode === 'hash' ? 'medusa 2.21 dedupe' : 'medusa 2.23 dedupe';
  const store = harness(mode);
  describeProductEditConformance(name, store, [{ ...change, other: 1000 }, { field: 'barcode', from: 'B1', to: 'B2', other: 'B3' },
    { field: 'sku', from: 'A-1', to: 'A-2', other: 'A-3' }, { field: 'name', from: 'Shirt', to: 'Tee', other: 'Other' },
    { field: 'status', from: 'draft', to: 'published', other: 'rejected' },
    { field: 'categories', from: ['cat_a', 'cat_b'], to: ['cat_b', 'cat_c'], other: ['cat_a'] }]);
  it(`${name} preserves the other default price`, async () => {
    const { edit, context, target, eur } = store.setup(change.field, change.from);
    const before = structuredClone(eur());
    expect(before).toBeDefined();
    expect((await edit.update(context, target, change)).status).toBe('saved');
    expect(eur()).toEqual(before);
  });
}
