import { expect, it } from 'vitest';
import { decideProductEdit, type ProductEditChange, type ProductEditResult, type ProductEditSnapshot } from '@tallyui/core';
import { createVendureConnector } from '@tallyui/connector-vendure';
import { describeProductEditConformance, type ProductEditHarness } from './conformance';

// A fake of the Vendure POS plugin's two product-edit routes, following vendurepos'
// packages/vendure-plugin/src/service/product-edit.service.ts: one product `prod` with one variant `var`.
const KEYS: Record<string, string> = { basePrice: 'basis,field,from,to', stockOnHand: 'field,from,locationId,to',
  manageStock: 'field,from,to', name: 'field,from,to', sku: 'field,from,to', status: 'field,from,to' };
const STATUS_OPTIONS = [{ value: 'enabled', label: 'Enabled', leavesTill: false }, { value: 'disabled', label: 'Disabled', leavesTill: true }];
const VARIANT_FIELDS = ['basePrice', 'stockOnHand', 'manageStock', 'sku'];
const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const keys = (value: Record<string, unknown>) => Object.keys(value).sort().join();
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const invalid = (message: string): ProductEditResult => ({ status: 'refused', code: 'invalid', message });

/** The service's parseBody value checks: enough for the suite's invalid cases. */
function inRange(change: Record<string, unknown>): boolean {
  const { field, from, to, basis } = change;
  switch (field) {
    case 'basePrice': return count(from) && count(to) && plain(basis) && keys(basis) === 'currency,taxInclusive'
      && typeof basis.currency === 'string' && typeof basis.taxInclusive === 'boolean';
    case 'stockOnHand': return (from === null || count(from)) && count(to) && (change.locationId === null || typeof change.locationId === 'string');
    case 'manageStock': return ['on', 'off', 'inherit'].includes(from as string) && (to === 'on' || to === 'off');
    case 'name': return typeof from === 'string' && typeof to === 'string' && to.trim().length >= 1;
    case 'sku': return (from === null || typeof from === 'string') && (to === null || (typeof to === 'string' && to !== ''));
    default: return typeof from === 'string' && typeof to === 'string';
  }
}

function plugin() {
  const store: Record<string, unknown> = { basePrice: 1500, stockOnHand: 5, manageStock: 'inherit', name: 'Mug', sku: 'MUG-1', status: 'enabled' };
  const bodies: unknown[] = [];
  let writes = 0;
  const variantKeys = (): ProductEditSnapshot => ({
    sku: { value: store.sku as string | null },
    basePrice: { amount: store.basePrice as number, currency: 'USD', taxInclusive: false },
    stockOnHand: { quantity: store.stockOnHand as number | null, location: { id: 'loc', name: 'Main' } },
    manageStock: { value: store.manageStock as 'on' | 'off' | 'inherit' },
  });
  // A variant target holds only the variant's keys; the product target of a one-variant product holds everything.
  const snapshot = (variantId?: string): ProductEditSnapshot => variantId !== undefined ? variantKeys() : {
    readOnly: { categories: { reason: 'Vendure sets a product\'s collections by each collection\'s filters; change them in the Vendure Admin.' },
      meta: { reason: 'Custom fields are edited in the Vendure Admin.' } },
    name: { value: store.name as string },
    status: { value: store.status as string, options: STATUS_OPTIONS },
    ...variantKeys(),
  };
  const missing = (productId: string, variantId?: string) => productId !== 'prod' ? 'product_not_found'
    : variantId !== undefined && variantId !== 'var' ? 'variant_not_found' : undefined;

  function update(productId: string, body: unknown): ProductEditResult {
    if (!plain(body) || !['change', 'change,variantId'].includes(keys(body)) || ('variantId' in body && typeof body.variantId !== 'string')) {
      return invalid('Expected a body of { change, variantId? } with variantId a string');
    }
    const { change } = body;
    if (!plain(change)) return invalid('Expected change to be an object');
    const field = change.field as string;
    if (field === 'salePrice' || field === 'categories' || field === 'meta') return invalid(`${field} is not editable in Vendure`);
    if (!(field in KEYS) || keys(change) !== KEYS[field]) return invalid('Expected change to be one of the editable fields with exactly its keys');
    if (!inRange(change)) return invalid(`The ${field} change's values are out of range or of the wrong type`);
    const variantId = body.variantId as string | undefined;
    if (missing(productId, variantId)) return { status: 'refused', code: 'not_found' };
    // decideProductEdit holds the service's order: invalid, conflict on a missing field or another basis or location,
    // already before conflict, then the status options.
    const decision = decideProductEdit(change as ProductEditChange, snapshot(variantId));
    if ('status' in decision) return decision;
    store[field] = change.to;
    writes++;
    return { status: 'saved', snapshot: snapshot(variantId) };
  }

  const send: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const match = /^\/tally\/v1\/products\/([^/]+)\/edit$/.exec(url.pathname);
    if (!match) return Response.json({ statusCode: 404, message: 'Not Found' }, { status: 404 });
    const productId = decodeURIComponent(match[1]);
    if (init?.method === 'GET') {
      const variantId = url.searchParams.get('variantId') ?? undefined;
      const code = missing(productId, variantId);
      return code ? Response.json({ code, message: 'Not in this channel' }, { status: 404 }) : Response.json({ snapshot: snapshot(variantId) });
    }
    if (init?.method !== 'POST') throw new Error(`Unexpected ${init?.method} ${url.pathname}`);
    const body: unknown = JSON.parse(String(init.body));
    bodies.push(body);
    return Response.json(update(productId, body));
  };
  return { store, send, bodies: () => bodies, writes: () => writes };
}

const harness = {
  setup(field, value) {
    const { store, send, bodies, writes } = plugin();
    if (field in store) store[field] = value;
    return {
      edit: createVendureConnector().productEdit!,
      target: VARIANT_FIELDS.includes(field) ? { productId: 'prod', variantId: 'var' } : { productId: 'prod' },
      context: { connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: { Authorization: 'Bearer till' }, fetch: send },
      stored: () => store[field], writes, bodies,
      changeBehindTheTill(next) { store[field] = next; },
    };
  },
} satisfies ProductEditHarness;

// The plugin stores status as Vendure's boolean `enabled`, so another person's edit to a third value stands in for
// any status the till did not open on: with only two values, `other` would equal `from` or `to`.
describeProductEditConformance('vendure plugin', harness, [
  { field: 'basePrice', from: 1500, to: 1250, basis: { currency: 'USD', taxInclusive: false }, other: 1000 },
  { field: 'stockOnHand', from: 5, to: 7, locationId: 'loc', other: 3 },
  { field: 'manageStock', from: 'off', to: 'on', other: 'inherit' },
  { field: 'name', from: 'Mug', to: 'Big mug', other: 'Cup' },
  { field: 'sku', from: 'MUG-1', to: 'MUG-2', other: 'MUG-9' },
  { field: 'status', from: 'enabled', to: 'disabled', other: 'archived' },
]);

it('vendure plugin receives exactly { change, variantId } for a base price update', async () => {
  const change = { field: 'basePrice', from: 1500, to: 1250, basis: { currency: 'USD', taxInclusive: false } } as const;
  const { edit, context, target, bodies } = harness.setup(change.field, change.from);
  expect(target).toEqual({ productId: 'prod', variantId: 'var' });
  expect((await edit.update(context, target, change)).status).toBe('saved');
  expect(bodies()).toEqual([{ change, variantId: 'var' }]);
  const [body] = bodies() as Record<string, Record<string, unknown>>[];
  expect(Object.keys(body).sort()).toEqual(['change', 'variantId']);
  expect(Object.keys(body.change).sort()).toEqual(['basis', 'field', 'from', 'to']);
});
