import { describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, CustomerServiceError, ProductEditPricesChangedError, type ProductEditChange, type ProductEditTarget, type SyncContext } from '@tallyui/core';
import { createWooCommerceConnector, woocommerceConnector } from './index';
import { createWooProductEdit, wooProductEdit } from './product-edit';

type Row = Record<string, unknown>;
const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const target = { productId: '23' };
const variant = { ...target, variantId: '47' };
const uuid = '3dab2e35-80a6-4719-8c81-97fd7bebb52d';
const variantUuid = '3e450687-efb8-42bd-a23e-94dc36fc8f5b';
const product = {
  id: 23, type: 'simple', regular_price: '10.00', sale_price: '8.00',
  meta_data: [{ key: '_woocommerce_pos_uuid', value: uuid }], _rxdb_revision: 'rev1',
};
const variation = {
  ...product, id: 47, type: 'variation', parent_id: 23, meta_data: [{ key: '_woocommerce_pos_uuid', value: variantUuid }],
};
const tracked = { ...product, manage_stock: true, stock_quantity: 5 };
const trackedVariation = { ...variation, manage_stock: true, stock_quantity: 5 };
const inherited = { ...variation, manage_stock: 'parent', stock_quantity: 9 };
const untracked = { ...product, manage_stock: false, stock_quantity: null };
const settings = { currency: 'usd', prices_include_tax: 'yes', price_num_decimals: 2 };
const basis = { currency: 'USD', taxInclusive: true };
const regular = (to: number): ProductEditChange => ({ field: 'basePrice', from: 1000, to, basis });
const sale = (to: number | null): ProductEditChange => ({ field: 'salePrice', from: 800, to, basis });
const snapshot = (basePrice: number, salePrice: number | null) => ({
  basePrice: { ...basis, amount: basePrice }, salePrice: { ...basis, amount: salePrice },
});
const invalid = { status: 'refused', code: 'invalid', reason: 'sale_not_below_regular', message: 'The sale price must be lower than the regular price.' };
const unreadableRegular = { status: 'refused', code: 'invalid', message: 'This product has no regular price the till can read, so the sale price was not saved.' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const saved = (document: Row) => json(200, { document, currentRevision: 'rev3' });
const stale = (current: Row, currentRevision = 'rev2') => json(409, { code: 'woo_rxdb_sync_conflict', current, currentRevision });

interface Store {
  row?: Row | null;
  store?: Row;
  version?: string;
  unauthorized?: string;
  pushes?: Response[];
}

function shop({ row = product, store = settings, version = '2.0.4', unauthorized, pushes = [] }: Store = {}) {
  const posts: Array<{ url: string; headers: Headers; body: Row }> = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const href = String(url);
    if (init?.method === 'POST') {
      posts.push({ url: href, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
      const reply = pushes.shift();
      if (!reply) throw new Error('unexpected push');
      return reply;
    }
    if (href === `${baseUrl}/${unauthorized}`) return json(401, {});
    if (href === `${baseUrl}/site`) return json(200, { wcpos_version: version });
    if (href === `${baseUrl}/stores`) return json(200, [store]);
    if (href === `${baseUrl}/products?include=23&per_page=1` || href === `${baseUrl}/variations?include=47&per_page=1`) {
      return json(200, row ? [row] : []);
    }
    throw new Error(`unexpected ${href}`);
  });
  const context: SyncContext = { connectorId: 'woocommerce', baseUrl, headers: { Authorization: 'Bearer t' }, fetch };
  let n = 0;
  const edit = createWooProductEdit({ newId: () => `mutation-${++n}` });
  return {
    posts, fetch,
    read: (id: ProductEditTarget = target) => edit.read(context, id),
    update: (change: ProductEditChange, id: ProductEditTarget = target) => edit.update(context, id, change),
  };
}

describe('WooCommerce product prices', () => {
  it('writes a regular price as a d-place string', async () => {
    const store = shop({ row: { ...product, sale_price: '' }, pushes: [saved({ ...product, regular_price: '12.50', sale_price: '' })] });
    expect(await store.update(regular(1250))).toEqual({ status: 'saved', snapshot: snapshot(1250, null) });
    expect(store.fetch.mock.calls.filter(([, init]) => init?.method === 'GET').map(([url]) => url).sort()).toEqual([
      `${baseUrl}/products?include=23&per_page=1`, `${baseUrl}/site`, `${baseUrl}/stores`,
    ]);
    expect(store.posts).toHaveLength(1);
    const [post] = store.posts;
    expect(post.url).toBe(`${baseUrl}/push/products`);
    expect(post.body).toEqual({
      mutationId: 'mutation-1', operation: 'update', collection: 'products', recordId: uuid,
      baseRevision: 'rev1', payload: { regular_price: '12.50' },
    });
    expect(post.headers.has('Idempotency-Key')).toBe(false);
    expect(post.headers.has('If-Match')).toBe(false);

    // Dividing by 100 in floating point before formatting would round the last cent up.
    const large = shop({ pushes: [saved({ ...product, regular_price: '90071992547409.90' })] });
    expect((await large.update(regular(9007199254740990))).status).toBe('saved');
    expect(large.posts[0].body.payload).toEqual({ regular_price: '90071992547409.90' });
  });

  it('does not offer the regular price beside a sale price it cannot read', async () => {
    for (const sale_price of ['-5', 'abc', undefined, null]) {
      const store = shop({ row: { ...product, sale_price } });
      expect(await store.read()).not.toHaveProperty('basePrice');
      expect((await store.update(regular(1250))).status).toBe('conflict');
      expect(store.posts).toEqual([]);
    }
    const store = shop({ pushes: [stale({ ...product, sale_price: '-5' })] });
    expect((await store.update(regular(1250))).status).toBe('conflict');
    expect(store.posts).toHaveLength(1);
  });

  it('throws when a regular price write changed the sale price', async () => {
    const subMinor = { ...product, sale_price: '8.009' };
    for (const { row, sale_price } of [
      { row: product, sale_price: '' },
      { row: product, sale_price: '7.00' },
      { row: { ...product, date_on_sale_from: '2027-01-01' }, sale_price: '' },
      { row: subMinor, sale_price: '8.00' },
    ]) {
      const store = shop({ row, pushes: [saved({ ...row, regular_price: '12.50', sale_price })] });
      const result = store.update(regular(1250));
      await expect(result).rejects.toBeInstanceOf(ProductEditPricesChangedError);
      await expect(result).rejects.toMatchObject({ code: 'server', priceIds: ['sale_price'] });
      expect(store.posts).toHaveLength(1);
    }
    const current = { ...product, sale_price: '7.00' };
    const changed = shop({ pushes: [stale(current), saved({ ...product, regular_price: '12.50' })] });
    const result = changed.update(regular(1250));
    await expect(result).rejects.toBeInstanceOf(ProductEditPricesChangedError);
    await expect(result).rejects.toMatchObject({ code: 'server', priceIds: ['sale_price'] });
    expect(changed.posts).toHaveLength(2);
    const resend = shop({ pushes: [stale(current), saved({ ...current, regular_price: '12.50' })] });
    expect((await resend.update(regular(1250))).status).toBe('saved');
    const roundedUp = shop({ row: subMinor, pushes: [saved({ ...product, regular_price: '12.50', sale_price: '8.01' })] });
    expect((await roundedUp.update(regular(1250))).status).toBe('saved');
    const rounded = shop({ row: { ...product, sale_price: '8.001' }, pushes: [saved({ ...product, regular_price: '12.50' })] });
    expect((await rounded.update(regular(1250))).status).toBe('saved');
  });

  it('refuses a regular price at or below the sale price', async () => {
    for (const row of [product, { ...product, date_on_sale_from: '2027-01-01' }, { ...product, sale_price: '8.001' }]) {
      const store = shop({ row });
      expect(await store.update(regular(800))).toEqual(invalid);
      expect(await store.update(regular(799))).toEqual(invalid);
      expect(store.posts).toEqual([]);
    }
  });

  it('writes a sale price below the regular price', async () => {
    const store = shop({ pushes: [saved({ ...product, sale_price: '9.00' })] });
    expect(await store.update(sale(900))).toEqual({ status: 'saved', snapshot: snapshot(1000, 900) });
    expect(store.posts[0].body.payload).toEqual({ sale_price: '9.00' });
  });

  it('refuses a sale price at or above the regular price', async () => {
    const store = shop();
    expect(await store.update(sale(1000))).toEqual(invalid);
    expect(await store.update(sale(1001))).toEqual(invalid);
    expect(store.posts).toEqual([]);
    const unset = shop({ row: { ...product, regular_price: '' } });
    expect(await unset.update(sale(900))).toStrictEqual(unreadableRegular);
    expect(unset.posts).toEqual([]);
    const subcent = shop({ row: { ...product, regular_price: '10.001' } });
    expect(await subcent.update(sale(900))).toStrictEqual(unreadableRegular);
    expect(subcent.posts).toEqual([]);
  });

  it('clears the sale price with an empty string', async () => {
    const store = shop({ pushes: [saved({ ...product, sale_price: '' })] });
    expect(await store.update(sale(null))).toEqual({ status: 'saved', snapshot: snapshot(1000, null) });
    expect(store.posts[0].body.payload).toEqual({ sale_price: '' });
  });

  it('writes a variation through push/variations without parent_id', async () => {
    const store = shop({ row: variation, pushes: [saved({ ...variation, sale_price: '9.00' })] });
    expect(await store.update(sale(900), variant)).toEqual({ status: 'saved', snapshot: snapshot(1000, 900) });
    expect(store.fetch).toHaveBeenCalledWith(`${baseUrl}/variations?include=47&per_page=1`, expect.objectContaining({ method: 'GET' }));
    expect(store.posts).toHaveLength(1);
    expect(store.posts[0].url).toBe(`${baseUrl}/push/variations`);
    expect(store.posts[0].body).toEqual({
      mutationId: 'mutation-1', operation: 'update', collection: 'variations', recordId: variantUuid,
      baseRevision: 'rev1', payload: { sale_price: '9.00' },
    });
    const wrongParent = shop({ row: { ...variation, parent_id: 24 } });
    expect(await wrongParent.read(variant)).toBeNull();
    expect(await wrongParent.update(sale(900), variant)).toEqual({ status: 'refused', code: 'not_found' });
    expect(wrongParent.posts).toEqual([]);
  });

  it('offers nothing on grouped or external products', async () => {
    for (const type of ['grouped', 'external']) {
      const store = shop({ version: '2.0.8', row: { ...tracked, type } });
      expect(await store.read()).toEqual({});
      expect(await store.update(regular(1250))).toEqual({ status: 'conflict', snapshot: {} });
      expect(await store.update(sale(900))).toEqual({ status: 'conflict', snapshot: {} });
      expect(store.posts).toEqual([]);
    }
  });

  it('refuses a price the store cannot keep exactly', async () => {
    const store = shop({ store: { ...settings, price_num_decimals: 1 }, pushes: [saved({ ...product, regular_price: '12.5' })] });
    expect(await store.update(regular(1251))).toEqual({
      status: 'refused', code: 'invalid', message: 'This store keeps USD prices to 1 decimal places, so this price cannot be saved exactly.',
    });
    expect(store.posts).toEqual([]);
    expect((await store.update(regular(1250))).status).toBe('saved');
    expect(store.posts[0].body.payload).toEqual({ regular_price: '12.5' });
  });

  it('refuses a negative price without a request', async () => {
    const store = shop();
    for (const to of [-1, Number.MAX_SAFE_INTEGER + 1]) {
      expect(await store.update(regular(to))).toEqual({ status: 'refused', code: 'invalid' });
      expect(await store.update(sale(to))).toEqual({ status: 'refused', code: 'invalid' });
    }
    expect(store.fetch).not.toHaveBeenCalled();
  });

  it("pads a price to the store's extra decimals", async () => {
    const store = shop({ store: { ...settings, price_num_decimals: 3 }, pushes: [saved({ ...product, regular_price: '12.500' })] });
    expect(await store.update(regular(1250))).toEqual({ status: 'saved', snapshot: snapshot(1250, 800) });
    expect(store.posts[0].body.payload).toEqual({ regular_price: '12.500' });
  });

  it('omits a stored price with more places than the currency', async () => {
    const store = shop({ row: { ...product, regular_price: '10.001', sale_price: '8.000' } });
    const onlySale = { salePrice: { ...basis, amount: 800 } };
    expect(await store.read()).toEqual(onlySale);
    expect(await store.update(regular(1250))).toEqual({ status: 'conflict', snapshot: onlySale });
    expect(store.posts).toEqual([]);
    const other = shop({ row: { ...product, sale_price: '8.009' } });
    expect(await other.read()).toEqual({ basePrice: { ...basis, amount: 1000 } });
    expect((await other.update(sale(900))).status).toBe('conflict');
    expect(other.posts).toEqual([]);
  });

  it('offers no sale price on a scheduled sale', async () => {
    for (const key of ['date_on_sale_from', 'date_on_sale_to']) {
      const store = shop({ row: { ...product, [key]: '2027-01-01T00:00:00' } });
      const onlyRegular = { basePrice: { ...basis, amount: 1000 } };
      expect(await store.read()).toEqual(onlyRegular);
      expect(await store.update(sale(null))).toEqual({ status: 'conflict', snapshot: onlyRegular });
      expect(store.posts).toEqual([]);
    }
  });

  it('resends once on a stale revision', async () => {
    const store = shop({ pushes: [stale(product), saved({ ...product, regular_price: '12.50' })] });
    expect(await store.update(regular(1250))).toEqual({ status: 'saved', snapshot: snapshot(1250, 800) });
    expect(store.posts).toHaveLength(2);
    expect(store.posts[0].body.baseRevision).toBe('rev1');
    expect(store.posts[1].body).toEqual({ ...store.posts[0].body, mutationId: 'mutation-2', baseRevision: 'rev2' });
  });

  it('rechecks the sale against the regular price before resending', async () => {
    const lowered = shop({ pushes: [stale({ ...product, regular_price: '9.00' })] });
    expect(await lowered.update(sale(900))).toEqual(invalid);
    expect(lowered.posts).toHaveLength(1);
    const unset = shop({ pushes: [stale({ ...product, regular_price: '' })] });
    expect(await unset.update(sale(900))).toStrictEqual(unreadableRegular);
    expect(unset.posts).toHaveLength(1);
    const raised = shop({ pushes: [stale({ ...product, sale_price: '9.50' })] });
    expect(await raised.update(regular(900))).toEqual(invalid);
    expect(raised.posts).toHaveLength(1);
  });

  it('returns already from a stale revision that holds the value', async () => {
    const store = shop({ pushes: [stale({ ...product, regular_price: '12.50' })] });
    expect(await store.update(regular(1250))).toEqual({ status: 'already', snapshot: snapshot(1250, 800) });
    expect(store.posts).toHaveLength(1);
  });

  it('returns conflict when the store moved', async () => {
    const store = shop({ pushes: [stale({ ...product, sale_price: '8.50' })] });
    expect(await store.update(sale(900))).toEqual({ status: 'conflict', snapshot: snapshot(1000, 850) });
    expect(store.posts).toHaveLength(1);
  });

  it('stops after a second stale revision', async () => {
    const store = shop({ pushes: [stale(product), stale({ ...product, sale_price: '7.00' }, 'rev3')] });
    expect(await store.update(regular(1250))).toEqual({ status: 'conflict', snapshot: snapshot(1000, 700) });
    expect(store.posts).toHaveLength(2);
  });

  it('throws a server error on a locked record', async () => {
    for (const reply of [json(409, { code: 'woo_rxdb_sync_record_locked' }), json(409, { code: 'woo_rxdb_sync_in_progress' }), json(503, {})]) {
      const store = shop({ pushes: [reply] });
      const result = store.update(sale(900));
      await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
      await expect(result).rejects.toMatchObject({ code: 'server' });
      expect(store.posts).toHaveLength(1);
    }
  });

  it('refuses not_found for a missing product', async () => {
    const store = shop({ row: null });
    expect(await store.read()).toBeNull();
    expect(await store.update(regular(1250))).toEqual({ status: 'refused', code: 'not_found' });
    expect(store.posts).toEqual([]);
  });

  it('maps the push 404 to not_found', async () => {
    const store = shop({ pushes: [json(404, { code: 'woo_rxdb_sync_record_not_found' })] });
    expect(await store.update(regular(1250))).toEqual({ status: 'refused', code: 'not_found' });
  });

  it('throws unauthorized on 401', async () => {
    for (const unauthorized of ['site', 'stores', 'products?include=23&per_page=1', 'variations?include=47&per_page=1']) {
      const store = shop({ unauthorized });
      await expect(store.read(unauthorized.startsWith('variations') ? variant : target)).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    }
    const store = shop({ pushes: [json(401, {})] });
    await expect(store.update(regular(1250))).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
  });

  it('refuses forbidden', async () => {
    for (const reply of [json(403, {}), json(400, { code: 'woocommerce_rest_cannot_edit' }), json(422, { code: 'rest_forbidden' })]) {
      const store = shop({ pushes: [reply] });
      expect(await store.update(regular(1250))).toEqual({ status: 'refused', code: 'forbidden' });
    }
  });

  it("refuses invalid with the store's message", async () => {
    for (const status of [400, 422]) {
      const store = shop({ pushes: [json(status, { message: 'x'.repeat(201) })] });
      expect(await store.update(sale(900))).toEqual({ status: 'refused', code: 'invalid', message: 'x'.repeat(200) });
    }
  });

  it('throws when the saved price differs from the one sent', async () => {
    for (const [change, id] of [[regular(1250), 'regular_price'], [sale(900), 'sale_price'], [sale(null), 'sale_price']] as const) {
      const store = shop({ pushes: [saved(product)] });
      const result = store.update(change);
      await expect(result).rejects.toBeInstanceOf(ProductEditPricesChangedError);
      await expect(result).rejects.toMatchObject({ code: 'server', priceIds: [id] });
      expect(store.posts).toHaveLength(1);
    }
  });

  it('offers nothing without a uuid or revision', async () => {
    for (const row of [{ ...tracked, meta_data: [] }, { ...tracked, _rxdb_revision: undefined }]) {
      const store = shop({ version: '2.0.8', row });
      expect(await store.read()).toEqual({});
      expect(await store.update(regular(1250))).toEqual({ status: 'conflict', snapshot: {} });
      expect(store.posts).toEqual([]);
    }
  });

  it('offers nothing below WCPOS 2.0.4', async () => {
    const store = shop({ version: '2.0.3', row: tracked });
    expect(await store.read()).toEqual({});
    expect(await store.update(sale(900))).toEqual({ status: 'conflict', snapshot: {} });
    expect(store.posts).toEqual([]);
  });

  it('wires productEdit on the connector', () => {
    expect(createWooCommerceConnector().productEdit).toBe(wooProductEdit);
    expect(woocommerceConnector.productEdit).toBe(wooProductEdit);
  });
});

describe('WooCommerce product stock', () => {
  const version = '2.0.8';
  const prices = snapshot(1000, 800);
  const on = { value: 'on' };
  const off = { value: 'off' };
  const inherit = { value: 'inherit' };
  const count = (quantity: number | null) => ({ ...prices, manageStock: on, stockOnHand: { quantity } });
  const change: ProductEditChange = { field: 'stockOnHand', from: 5, to: 7, locationId: null };
  const turnOn: ProductEditChange = { field: 'manageStock', from: 'off', to: 'on' };
  const turnOff: ProductEditChange = { field: 'manageStock', from: 'on', to: 'off' };

  it('reads stock and manage stock', async () => {
    expect(await shop({ version, row: tracked }).read()).toStrictEqual(count(5));
    expect(await shop({ version, row: trackedVariation }).read(variant)).toStrictEqual(count(5));
    expect(await shop({ version, row: { ...tracked, stock_quantity: -1 } }).read()).toStrictEqual(count(-1));
  });

  it('offers stock but no price on a variable parent', async () => {
    const store = shop({ version, row: { ...tracked, type: 'variable' } });
    const stock = { manageStock: on, stockOnHand: { quantity: 5 } };
    expect(await store.read()).toStrictEqual(stock);
    expect(await store.update(regular(1250))).toEqual({ status: 'conflict', snapshot: stock });
    expect(await store.update(sale(900))).toEqual({ status: 'conflict', snapshot: stock });
    expect(store.posts).toHaveLength(0);
  });

  it('offers no count while stock is not managed', async () => {
    expect(await shop({ version, row: { ...tracked, manage_stock: false } }).read()).toStrictEqual({ ...prices, manageStock: off });
  });

  it("offers no count on a variation that uses its parent's stock", async () => {
    expect(await shop({ version, row: inherited }).read(variant)).toStrictEqual({ ...prices, manageStock: inherit });
  });

  it('reads an unset count as null', async () => {
    expect(await shop({ version, row: { ...tracked, stock_quantity: null } }).read()).toStrictEqual(count(null));
  });

  it('offers no count it cannot read as a whole number', async () => {
    for (const stock_quantity of [2.5, '5', undefined, Number.MAX_SAFE_INTEGER + 1]) {
      expect(await shop({ version, row: { ...tracked, stock_quantity } }).read()).toStrictEqual({ ...prices, manageStock: on });
    }
  });

  it('offers nothing for a manage stock value it cannot read', async () => {
    for (const manage_stock of [undefined, 'parent', 'true', 1, null]) {
      expect(await shop({ version, row: { ...tracked, manage_stock } }).read()).toStrictEqual(prices);
    }
  });

  it('offers no count below WCPOS 2.0.8', async () => {
    for (const older of ['2.0.4', '2.0.5', '2.0.6', '2.0.7']) {
      expect(await shop({ version: older, row: tracked }).read()).toStrictEqual({ ...prices, manageStock: on });
    }
  });

  it('writes a count as a number', async () => {
    for (const from of [5, null]) {
      const store = shop({ version, row: { ...tracked, stock_quantity: from }, pushes: [saved({ ...tracked, stock_quantity: 7 })] });
      expect(await store.update({ ...change, from })).toEqual({ status: 'saved', snapshot: count(7) });
      expect(store.posts).toHaveLength(1);
      expect(store.posts[0].url).toBe(`${baseUrl}/push/products`);
      expect(store.posts[0].body).toStrictEqual({
        mutationId: 'mutation-1', operation: 'update', collection: 'products', recordId: uuid,
        baseRevision: 'rev1', payload: { stock_quantity: 7 },
      });
    }
  });

  it("writes a variation's count through push/variations", async () => {
    const store = shop({ version, row: trackedVariation, pushes: [saved({ ...trackedVariation, stock_quantity: 7 })] });
    expect(await store.update(change, variant)).toEqual({ status: 'saved', snapshot: count(7) });
    expect(store.posts).toHaveLength(1);
    expect(store.posts[0].url).toBe(`${baseUrl}/push/variations`);
    expect(store.posts[0].body).toStrictEqual({
      mutationId: 'mutation-1', operation: 'update', collection: 'variations', recordId: variantUuid,
      baseRevision: 'rev1', payload: { stock_quantity: 7 },
    });
  });

  it("reports the store's count when a sale landed during the write", async () => {
    const store = shop({ version, row: tracked, pushes: [saved({ ...tracked, stock_quantity: 6, regular_price: '12.50' })] });
    expect(await store.update(change)).toEqual({ status: 'saved', snapshot: { ...count(6), ...snapshot(1250, 800) } });
    expect(store.posts).toHaveLength(1);
  });

  it('throws when the answer shows no count', async () => {
    for (const document of [untracked, { ...tracked, stock_quantity: '7' }]) {
      const store = shop({ version, row: tracked, pushes: [saved(document)] });
      await expect(store.update(change)).rejects.toBeInstanceOf(CustomerServiceError);
      expect(store.posts).toHaveLength(1);
    }
  });

  it('throws and does not resend when the stock write failed', async () => {
    const code = 'woo_rxdb_sync_stock_write_failed';
    const store = shop({ version, row: tracked, pushes: [json(500, { code })] });
    const result = store.update(change);
    await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
    await expect(result).rejects.toThrow(code);
    expect(store.posts).toHaveLength(1);
  });

  it('resends a count once when another field changed', async () => {
    const current = { ...tracked, regular_price: '12.50' };
    const store = shop({ version, row: tracked, pushes: [stale(current), saved({ ...current, stock_quantity: 7 })] });
    expect(await store.update(change)).toEqual({ status: 'saved', snapshot: { ...count(7), ...snapshot(1250, 800) } });
    expect(store.posts).toHaveLength(2);
    expect(store.posts[0].body.baseRevision).toBe('rev1');
    expect(store.posts[1].body).toEqual({ ...store.posts[0].body, mutationId: 'mutation-2', baseRevision: 'rev2' });
  });

  it('does not resend a count the store changed', async () => {
    const moved = shop({ version, row: tracked, pushes: [stale({ ...tracked, stock_quantity: 4 })] });
    expect(await moved.update(change)).toEqual({ status: 'conflict', snapshot: count(4) });
    expect(moved.posts).toHaveLength(1);
    const stopped = shop({ version, row: tracked, pushes: [stale(untracked)] });
    expect(await stopped.update(change)).toEqual({ status: 'conflict', snapshot: { ...prices, manageStock: off } });
    expect(stopped.posts).toHaveLength(1);
  });

  it('does not write a count the store already holds', async () => {
    const store = shop({ version, row: { ...tracked, stock_quantity: 7 } });
    expect(await store.update(change)).toEqual({ status: 'already', snapshot: count(7) });
    expect(store.posts).toHaveLength(0);
  });

  it('refuses a count for a location', async () => {
    const store = shop({ version, row: tracked });
    expect(await store.update({ ...change, locationId: 'x' })).toEqual({ status: 'conflict', snapshot: count(5) });
    expect(store.posts).toHaveLength(0);
  });

  it('turns stock management on and off', async () => {
    const enabled = { ...tracked, stock_quantity: null };
    const start = shop({ version, row: untracked, pushes: [saved(enabled)] });
    expect(await start.update(turnOn)).toStrictEqual({ status: 'saved', snapshot: count(null) });
    expect(start.posts).toHaveLength(1);
    expect(start.posts[0].body).toStrictEqual({
      mutationId: 'mutation-1', operation: 'update', collection: 'products', recordId: uuid,
      baseRevision: 'rev1', payload: { manage_stock: true },
    });
    const stop = shop({ version, row: tracked, pushes: [saved(untracked)] });
    expect(await stop.update(turnOff)).toStrictEqual({ status: 'saved', snapshot: { ...prices, manageStock: off } });
    expect(stop.posts).toHaveLength(1);
    expect(stop.posts[0].body).toStrictEqual({
      mutationId: 'mutation-1', operation: 'update', collection: 'products', recordId: uuid,
      baseRevision: 'rev1', payload: { manage_stock: false },
    });
  });

  it('moves a variation on and off its own stock', async () => {
    const start = shop({ version, row: inherited, pushes: [saved(trackedVariation)] });
    expect(await start.update({ ...turnOn, from: 'inherit' }, variant)).toEqual({ status: 'saved', snapshot: count(5) });
    expect(start.posts).toHaveLength(1);
    expect(start.posts[0].url).toBe(`${baseUrl}/push/variations`);
    expect(start.posts[0].body).toMatchObject({ collection: 'variations', recordId: variantUuid });
    expect(start.posts[0].body.payload).toStrictEqual({ manage_stock: true });
    const stop = shop({ version, row: trackedVariation, pushes: [saved(inherited)] });
    expect(await stop.update(turnOff, variant)).toStrictEqual({ status: 'saved', snapshot: { ...prices, manageStock: inherit } });
    expect(stop.posts).toHaveLength(1);
    expect(stop.posts[0].url).toBe(`${baseUrl}/push/variations`);
    expect(stop.posts[0].body).toMatchObject({ collection: 'variations', recordId: variantUuid });
    expect(stop.posts[0].body.payload).toStrictEqual({ manage_stock: false });
  });

  it("refuses to turn off a variation that uses its parent's stock", async () => {
    const store = shop({ version, row: inherited });
    expect(await store.update({ ...turnOff, from: 'inherit' }, variant)).toEqual({
      status: 'refused', code: 'invalid', message: "This variation uses its parent product's stock. Change it on the parent product.",
    });
    expect(store.posts).toHaveLength(0);
  });

  it('says so when the store did not turn stock management on', async () => {
    for (const { row, document, id } of [
      { row: untracked, document: untracked, id: target },
      { row: { ...variation, manage_stock: false }, document: { ...variation, manage_stock: false }, id: variant },
      { row: { ...variation, manage_stock: false }, document: inherited, id: variant },
    ]) {
      const store = shop({ version, row, pushes: [saved(document)] });
      expect(await store.update(turnOn, id)).toEqual({
        status: 'refused', code: 'invalid',
        message: 'The store did not turn on stock management for this product. It may be turned off for the whole store in WooCommerce.',
      });
      expect(store.posts).toHaveLength(1);
    }
  });

  it('throws when the answer still shows stock management on', async () => {
    for (const { row, edit, document } of [
      { row: tracked, edit: turnOff, document: tracked },
      { row: tracked, edit: turnOff, document: product },
      { row: untracked, edit: turnOn, document: product },
    ]) {
      const store = shop({ version, row, pushes: [saved(document)] });
      await expect(store.update(edit)).rejects.toBeInstanceOf(CustomerServiceError);
      expect(store.posts).toHaveLength(1);
    }
  });

  it('does not resend a stock setting the store changed', async () => {
    const store = shop({ version, row: trackedVariation, pushes: [stale(inherited)] });
    expect(await store.update(turnOff, variant)).toEqual({ status: 'conflict', snapshot: { ...prices, manageStock: inherit } });
    expect(store.posts).toHaveLength(1);
  });
});
