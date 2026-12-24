import { describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, CustomerServiceError, type ProductEditChange, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { createMedusaAdminUserConnector } from './index';

const edit = createMedusaAdminUserConnector().productEdit!;
const target = { productId: 'prod' };
const admin = 'https://medusa.test/admin/';
const PRODUCT = `${admin}products/prod?fields=id,title,status,categories.id,categories.name`;
const categoriesUrl = (offset = 0) => `${admin}product-categories?fields=id,name,handle,parent_category_id&order=id&limit=100&offset=${offset}`;
const READ = [`GET ${categoriesUrl()}`, `GET ${PRODUCT}`];

type Row = { id: string; name: string; handle: string; parent_category_id: string | null };
const category = (id: string, name = id.toUpperCase(), parent: string | null = null, handle = `h-${id}`): Row => ({ id, name, handle, parent_category_id: parent });
const [a, b, c] = [category('a'), category('b'), category('c')];
const held = (...rows: Row[]) => rows.map(({ id, name }) => ({ id, name }));
const product = (over: Record<string, unknown> = {}) => Response.json({ product: { id: 'prod', title: 'Shirt', status: 'draft', categories: held(a), ...over } });
const page = (rows: unknown[] = [a, b, c], count = rows.length) => Response.json({ product_categories: rows, count, offset: 0, limit: 100 });

const STATUSES = [['draft', 'Draft'], ['proposed', 'Proposed'], ['published', 'Published'], ['rejected', 'Rejected']]
  .map(([value, label]) => ({ value, label, leavesTill: false }));
const options = held(a, b, c);
const snapshot = ({ title = 'Shirt', status = 'draft', ids = ['a'] } = {}) => ({
  name: { value: title }, status: { value: status, options: STATUSES }, categories: { ids, options, label: 'Categories' },
});

const CATEGORY_GONE = 'One of these categories is no longer in the store.';
const readOnlySnapshot = (reason: string, title = 'Shirt', status = 'draft'): ProductEditSnapshot => ({
  name: { value: title }, status: { value: status, options: STATUSES }, readOnly: { categories: { reason } },
});

const nameChange = { field: 'name', from: 'Shirt', to: 'Tee' } as const;
const statusChange = { field: 'status', from: 'draft', to: 'published' } as const;
const categoriesChange: ProductEditChange = { field: 'categories', from: ['a'], to: ['a', 'c'] };
const changes = [
  { change: nameChange, body: { title: 'Tee' } },
  { change: statusChange, body: { status: 'published' } },
  { change: categoriesChange, body: { categories: [{ id: 'a' }, { id: 'c' }] } },
];

function fixture(...responses: Response[]) {
  const send = vi.fn<typeof fetch>();
  for (const response of responses) send.mockResolvedValueOnce(response);
  const context: SyncContext = { connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: { Authorization: 'Bearer admin' },
    signal: new AbortController().signal, pricingContext: { region_id: 'reg', currency_code: 'usd' }, fetch: send };
  const requests = () => send.mock.calls.map(([url, init]) => `${init?.method} ${url}`);
  const posts = () => send.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init?.body)));
  return { context, send, requests, posts };
}

/** The option names a read offers for these listed categories. */
async function offered(rows: Row[], own: Row[] = []) {
  const { context } = fixture(page(rows), product({ categories: held(...own) }));
  return (await edit.read(context, target))?.categories?.options;
}

describe('Medusa product target', () => {
  it('reads the name, status and categories without a price request', async () => {
    const { context, send, requests } = fixture(page(), product());
    expect(await edit.read(context, target)).toStrictEqual(snapshot());
    expect(requests()).toEqual(READ);
    for (const [, init] of send.mock.calls) {
      expect(init?.signal).toBe(context.signal);
      expect(init?.headers).toMatchObject(context.headers);
    }
  });

  it('encodes the product id', async () => {
    const { context, requests } = fixture(page(), product());
    await edit.read(context, { productId: 'a/b' });
    expect(requests()[1]).toBe(`GET ${PRODUCT.replace('prod?', 'a%2Fb?')}`);
  });

  it.each<{ row: string; store: Record<string, unknown>; change: ProductEditChange; body: unknown; answer: Record<string, unknown>; expected: object }>([
    { row: 'M1 name', store: {}, change: nameChange, body: { title: 'Tee' }, answer: { title: 'Tee' }, expected: snapshot({ title: 'Tee' }) },
    { row: 'M4 status', store: {}, change: statusChange, body: { status: 'published' }, answer: { status: 'published' }, expected: snapshot({ status: 'published' }) },
    { row: 'M6 categories', store: { categories: held(a, b) }, change: { field: 'categories', from: ['b', 'a'], to: ['b', 'c'] },
      body: { categories: [{ id: 'b' }, { id: 'c' }] }, answer: { categories: held(c, b) }, expected: snapshot({ ids: ['c', 'b'] }) },
    { row: 'M7 no categories', store: {}, change: { field: 'categories', from: ['a'], to: [] }, body: { categories: [] }, answer: { categories: [] }, expected: snapshot({ ids: [] }) },
  ])('$row: saves with one POST of that field only', async ({ store, change, body, answer, expected }) => {
    const { context, send, requests, posts } = fixture(page(), product(store), product(answer));
    expect(await edit.update(context, target, change)).toStrictEqual({ status: 'saved', snapshot: expected });
    expect(requests()).toEqual([...READ, `POST ${PRODUCT}`]);
    expect(posts()).toEqual([body]);
    expect(send.mock.calls[2][1]?.headers).toMatchObject({ ...context.headers, 'Content-Type': 'application/json' });
  });

  it.each<{ row: string; store: Record<string, unknown>; change: ProductEditChange; result: object }>([
    { row: 'M2', store: { title: 'Other' }, change: nameChange, result: { status: 'conflict', snapshot: snapshot({ title: 'Other' }) } },
    { row: 'M3', store: { title: 'Tee' }, change: nameChange, result: { status: 'already', snapshot: snapshot({ title: 'Tee' }) } },
    { row: 'M8', store: {}, change: { field: 'categories', from: ['a'], to: ['gone'] }, result: { status: 'refused', code: 'invalid', message: CATEGORY_GONE } },
    { row: 'R3 a chosen category is gone', store: {}, change: { field: 'categories', from: ['a'], to: ['a', 'gone'] }, result: { status: 'refused', code: 'invalid', message: CATEGORY_GONE } },
    { row: 'R4 a repeated category', store: {}, change: { field: 'categories', from: ['a'], to: ['a', 'a'] }, result: { status: 'refused', code: 'invalid' } },
    { row: 'R4 a repeated category that is gone', store: {}, change: { field: 'categories', from: ['a'], to: ['gone', 'gone'] }, result: { status: 'refused', code: 'invalid' } },
    { row: 'R4 an empty category id', store: {}, change: { field: 'categories', from: ['a'], to: [''] }, result: { status: 'refused', code: 'invalid' } },
    { row: 'R5 a held category is gone', store: { categories: [] }, change: categoriesChange, result: { status: 'conflict', snapshot: snapshot({ ids: [] }) } },
    { row: 'R6 a status that is not an option', store: {}, change: { field: 'status', from: 'draft', to: 'archived' }, result: { status: 'refused', code: 'invalid' } },
    { row: 'M20 sku', store: {}, change: { field: 'sku', from: null, to: 'A-2' }, result: { status: 'conflict', snapshot: snapshot() } },
    { row: 'M20 barcode', store: {}, change: { field: 'barcode', from: null, to: 'B2' }, result: { status: 'conflict', snapshot: snapshot() } },
    { row: 'M20 base price', store: {}, change: { field: 'basePrice', from: 1500, to: 1250, basis: { currency: 'USD', taxInclusive: false } }, result: { status: 'conflict', snapshot: snapshot() } },
  ])('$row: writes nothing', async ({ store, change, result }) => {
    const { context, requests } = fixture(page(), product(store));
    expect(await edit.update(context, target, change)).toStrictEqual(result);
    expect(requests()).toEqual(READ);
  });

  it('M5: offers a status this connector does not know', async () => {
    const { context } = fixture(page(), product({ status: 'archived' }));
    expect((await edit.read(context, target))?.status).toEqual({ value: 'archived', options: [...STATUSES, { value: 'archived', label: 'archived', leavesTill: false }] });
  });

  it('M9: names a category whose row is gone altogether at the write', async () => {
    const { context, requests, posts } = fixture(page(), product(), new Response(null, { status: 404 }), product());
    expect(await edit.update(context, target, categoriesChange)).toStrictEqual({ status: 'refused', code: 'invalid', message: CATEGORY_GONE });
    expect(requests()).toEqual([...READ, `POST ${PRODUCT}`, `GET ${PRODUCT}`]);
    expect(posts()).toHaveLength(1);
  });

  it('M9: does not blame a category row when the second product read fails', async () => {
    const { context } = fixture(page(), product(), new Response(null, { status: 404 }), new Response(null, { status: 500 }));
    await expect(edit.update(context, target, categoriesChange)).rejects.toMatchObject({ name: 'CustomerServiceError', code: 'server', status: 500 });
  });

  it('R7: does not confirm a write that left out a category soft-deleted after the read', async () => {
    // A delete in Medusa's admin keeps the row: the write answers 200 and lands, and the product comes back without that category.
    const { context, requests, posts } = fixture(page(), product({ categories: held(a) }), product({ categories: held(a) }));
    const result = edit.update(context, target, categoriesChange);
    await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
    await expect(result).rejects.toMatchObject({ code: 'server', message: 'unexpected response', status: 200 });
    expect(requests()).toEqual([...READ, `POST ${PRODUCT}`]);
    expect(posts()).toEqual([{ categories: [{ id: 'a' }, { id: 'c' }] }]);
  });

  it.each(changes)('M10: refuses a $change.field write when the product is gone', async ({ change }) => {
    const gone = () => new Response(null, { status: 404 });
    const { context, requests } = fixture(page(), product(), gone(), gone());
    expect(await edit.update(context, target, change)).toStrictEqual({ status: 'refused', code: 'not_found' });
    expect(requests()).toEqual([...READ, `POST ${PRODUCT}`, ...(change.field === 'categories' ? [`GET ${PRODUCT}`] : [])]);
  });

  it.each(changes)("M11: refuses a $change.field 400 with the store's message", async ({ change, body }) => {
    for (const [answer, message] of [[{ message: 'Not this one.' }, { message: 'Not this one.' }], [{}, {}], [{ message: ' ' }, {}], [{ message: 1 }, {}]]) {
      const { context, posts } = fixture(page(), product(), Response.json(answer, { status: 400 }));
      expect(await edit.update(context, target, change)).toStrictEqual({ status: 'refused', code: 'invalid', ...message });
      expect(posts()).toEqual([body]);
    }
  });

  it('M12: maps the other failures of a write', async () => {
    const failing = (status: number) => fixture(page(), product(), new Response(null, { status }));
    expect(await edit.update(failing(403).context, target, nameChange)).toStrictEqual({ status: 'refused', code: 'forbidden' });
    await expect(edit.update(failing(401).context, target, nameChange)).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(edit.update(failing(500).context, target, nameChange)).rejects.toMatchObject({ name: 'CustomerServiceError', code: 'server', status: 500 });
    const { context, send, posts } = fixture(page(), product());
    send.mockRejectedValueOnce(new Error('offline'));
    await expect(edit.update(context, target, nameChange)).rejects.toMatchObject({ name: 'CustomerServiceError', code: 'network', message: 'offline' });
    expect(posts()).toHaveLength(1);
  });

  it.each(changes)('M13: rejects a $change.field answer that does not hold the value sent', async ({ change, body }) => {
    const { context, posts } = fixture(page(), product(), product());
    const result = edit.update(context, target, change);
    await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
    await expect(result).rejects.toMatchObject({ code: 'server', message: 'unexpected response', status: 200 });
    expect(posts()).toEqual([body]);
  });

  it('M21: leaves categories read-only past 20 pages and still edits the name', async () => {
    const reads = () => [...Array.from({ length: 20 }, () => page([a], 21)), product()];
    const expected = (title?: string) => readOnlySnapshot('This store has too many categories to edit here.', title);
    const { context, requests } = fixture(...reads(), ...reads(), product({ title: 'Tee' }), ...reads());
    expect(await edit.read(context, target)).toStrictEqual(expected());
    expect(requests()).toEqual([...Array.from({ length: 20 }, (_, index) => `GET ${categoriesUrl(index)}`), `GET ${PRODUCT}`]);
    expect(await edit.update(context, target, nameChange)).toStrictEqual({ status: 'saved', snapshot: expected('Tee') });
    expect(await edit.update(context, target, categoriesChange)).toStrictEqual({ status: 'conflict', snapshot: expected() });
  });

  it('F5: leaves categories read-only past 20 pages when the product comes without them', async () => {
    const reads = () => [...Array.from({ length: 20 }, () => page([a], 21)), product({ categories: undefined })];
    const expected = (title?: string) => readOnlySnapshot('This store has too many categories to edit here.', title);
    const { context, posts } = fixture(...reads(), ...reads(), product({ title: 'Tee', categories: undefined }), ...reads());
    expect(await edit.read(context, target)).toStrictEqual(expected());
    expect(await edit.update(context, target, nameChange)).toStrictEqual({ status: 'saved', snapshot: expected('Tee') });
    expect(await edit.update(context, target, categoriesChange)).toStrictEqual({ status: 'conflict', snapshot: expected() });
    expect(posts()).toEqual([{ title: 'Tee' }]);
  });

  it('M21: stops at the same limit when a page comes back empty', async () => {
    const { context, send } = fixture(page([a], 2), ...Array.from({ length: 19 }, () => page([], 2)), product());
    expect(await edit.read(context, target)).not.toHaveProperty('categories');
    expect(send).toHaveBeenCalledTimes(21);
  });

  describe('when the store refuses the category list with 403', () => {
    const refused = () => new Response(null, { status: 403 });
    const reason = "Your store account can't read the categories.";

    it('R9: reads the name and status, and says why the categories are read-only', async () => {
      const { context, requests } = fixture(refused(), product());
      expect(await edit.read(context, target)).toStrictEqual(readOnlySnapshot(reason));
      expect(requests()).toEqual(READ);
    });

    it('R9: treats a refused later page the same', async () => {
      const { context, requests } = fixture(page([a], 2), refused(), product());
      expect(await edit.read(context, target)).toStrictEqual(readOnlySnapshot(reason));
      expect(requests()).toEqual([`GET ${categoriesUrl()}`, `GET ${categoriesUrl(1)}`, `GET ${PRODUCT}`]);
    });

    it('R10: saves the name', async () => {
      const { context, requests, posts } = fixture(refused(), product(), product({ title: 'Tee' }));
      expect(await edit.update(context, target, nameChange)).toStrictEqual({ status: 'saved', snapshot: readOnlySnapshot(reason, 'Tee') });
      expect(requests()).toEqual([...READ, `POST ${PRODUCT}`]);
      expect(posts()).toEqual([{ title: 'Tee' }]);
    });

    it('R11: writes no categories', async () => {
      const { context, requests } = fixture(refused(), product());
      expect(await edit.update(context, target, categoriesChange)).toStrictEqual({ status: 'conflict', snapshot: readOnlySnapshot(reason) });
      expect(requests()).toEqual(READ);
    });

    // `Response.json` drops an undefined key, so the field is absent from the answer.
    it.each([{ answer: 'without', categories: undefined }, { answer: 'with null for', categories: null }])('F1: reads a product $answer the categories', async ({ categories }) => {
      const { context, requests } = fixture(refused(), product({ categories }));
      expect(await edit.read(context, target)).toStrictEqual(readOnlySnapshot(reason));
      expect(requests()).toEqual(READ);
    });

    it.each([
      { change: nameChange, body: { title: 'Tee' }, saved: readOnlySnapshot(reason, 'Tee') },
      { change: statusChange, body: { status: 'published' }, saved: readOnlySnapshot(reason, 'Shirt', 'published') },
    ])('F2: saves the $change.field when both answers leave the categories out', async ({ change, body, saved }) => {
      const { context, requests, posts } = fixture(refused(), product({ categories: undefined }), product({ ...body, categories: undefined }));
      expect(await edit.update(context, target, change)).toStrictEqual({ status: 'saved', snapshot: saved });
      expect(requests()).toEqual([...READ, `POST ${PRODUCT}`]);
      expect(posts()).toEqual([body]);
    });

    it('F3: writes no categories when the product comes without them', async () => {
      const { context, requests } = fixture(refused(), product({ categories: undefined }));
      expect(await edit.update(context, target, categoriesChange)).toStrictEqual({ status: 'conflict', snapshot: readOnlySnapshot(reason) });
      expect(requests()).toEqual(READ);
    });

    it.each([{ categories: [null] }, { categories: [{ id: 'a' }] }, { categories: 'a' }])('F4: still rejects malformed categories $categories', async ({ categories }) => {
      const unexpected = { name: 'CustomerServiceError', code: 'server', message: 'unexpected response', status: 200 };
      await expect(edit.read(fixture(refused(), product({ categories })).context, target)).rejects.toMatchObject(unexpected);
      for (const change of [nameChange, categoriesChange]) {
        const { context, requests } = fixture(refused(), product({ categories }));
        await expect(edit.update(context, target, change)).rejects.toMatchObject(unexpected);
        expect(requests()).toEqual(READ);
      }
    });
  });

  it('M22: qualifies only a name that occurs more than once', async () => {
    const rows = [category('1', 'Women'), category('2', 'Shirts', '1'), category('3', 'Men'), category('4', 'Shirts', '3'), category('5', 'Socks', '3')];
    expect(await offered(rows)).toEqual([
      { id: '3', name: 'Men' }, { id: '4', name: 'Men / Shirts' }, { id: '5', name: 'Socks' }, { id: '1', name: 'Women' }, { id: '2', name: 'Women / Shirts' },
    ]);
  });

  it('R17: keeps the path of a category the product is in', async () => {
    const rows = [category('1', 'Women'), category('2', 'Shirts', '1'), category('3', 'Men'), category('4', 'Shirts', '3')];
    const { context } = fixture(page(rows), product({ categories: held(rows[1]) }));
    expect((await edit.read(context, target))?.categories).toEqual({ ids: ['2'], label: 'Categories', options: [
      { id: '3', name: 'Men' }, { id: '4', name: 'Men / Shirts' }, { id: '1', name: 'Women' }, { id: '2', name: 'Women / Shirts' },
    ] });
  });

  it('M23: adds the handle when the full path occurs more than once', async () => {
    const rows = [category('1', 'Shirts', null, 'shirts-2'), category('2', 'Shirts', null, 'shirts'), category('3', 'Shirts', 'unlisted', 'shirts-3')];
    expect(await offered(rows)).toEqual([{ id: '1', name: 'Shirts (shirts-2)' }, { id: '3', name: 'Shirts (shirts-3)' }, { id: '2', name: 'Shirts (shirts)' }]);
  });

  it('M23: keeps a single name that reads like a path, and marks the path', async () => {
    const rows = [category('1', 'Men'), category('2', 'Shirts', '1'), category('3', 'Shirts'), category('4', 'Men / Shirts')];
    expect(await offered(rows)).toEqual([
      { id: '1', name: 'Men' }, { id: '4', name: 'Men / Shirts' }, { id: '2', name: 'Men / Shirts (h-2)' }, { id: '3', name: 'Shirts' },
    ]);
  });

  it('ends the path of categories that are their own ancestors', async () => {
    let reads = 0;
    // The bound makes a missing loop guard fail here instead of hanging the suite.
    const looped = (id: string, parent: string) => ({ id, name: id === 'men' ? 'Men' : 'Shirts', handle: id, get parent_category_id() {
      if (++reads > 100) throw new Error('the path walk does not end');
      return parent;
    } });
    const rows = [looped('one', 'men'), looped('men', 'one'), looped('own', 'own')];
    const answer = Object.assign(page(), { json: async () => ({ product_categories: rows, count: 3 }) });
    const { context } = fixture(answer, product({ categories: [] }));
    expect((await edit.read(context, target))?.categories?.options).toEqual([{ id: 'men', name: 'Men' }, { id: 'one', name: 'Men / Shirts' }, { id: 'own', name: 'Shirts' }]);
  });

  it('M24: always offers the categories the product is in', async () => {
    const own = category('z', 'Attic');
    const { context } = fixture(page(), product({ categories: held(a, own) }));
    expect((await edit.read(context, target))?.categories).toEqual({ ids: ['a', 'z'], options: [...held(a), { id: 'z', name: 'Attic' }, ...held(b, c)], label: 'Categories' });
    // It came without a handle, so its id tells it apart from a listed category of the same name.
    expect(await offered([category('1', 'Attic')], [own])).toEqual([{ id: '1', name: 'Attic (h-1)' }, { id: 'z', name: 'Attic (z)' }]);
  });

  it('M25: offers the categories of every page once', async () => {
    const rows = Array.from({ length: 250 }, (_, index) => category(`c${String(index).padStart(3, '0')}`));
    // The last page repeats a row, as when a category is added between two pages.
    const { context, requests } = fixture(page(rows.slice(0, 100), 251), page(rows.slice(100, 200), 251), page([rows[199], ...rows.slice(200)], 251), product({ categories: [] }));
    expect((await edit.read(context, target))?.categories?.options).toEqual(held(...rows));
    expect(requests()).toEqual([...[0, 100, 200].map(offset => `GET ${categoriesUrl(offset)}`), `GET ${PRODUCT}`]);
  });

  it.each(changes)('M26: answers a missing product, read or saved with a new $change.field', async ({ change }) => {
    const gone = () => new Response(null, { status: 404 });
    const { context, requests } = fixture(page(), gone(), page(), gone());
    expect(await edit.read(context, target)).toBeNull();
    expect(await edit.update(context, target, change)).toStrictEqual({ status: 'refused', code: 'not_found' });
    expect(requests()).toEqual([...READ, ...READ]);
  });

  it.each([
    { name: 'M27 missing title', over: { title: undefined } }, { name: 'M27 title that is not a string', over: { title: 1 } },
    { name: 'status that is not a string', over: { status: null } }, { name: 'missing categories', over: { categories: undefined } },
    { name: 'category without a name', over: { categories: [{ id: 'a' }] } }, { name: 'null category', over: { categories: [null] } },
  ])('rejects a product with a $name, read or saved', async ({ over }) => {
    const unexpected = { name: 'CustomerServiceError', code: 'server', message: 'unexpected response', status: 200 };
    await expect(edit.read(fixture(page(), product(over)).context, target)).rejects.toMatchObject(unexpected);
    await expect(edit.update(fixture(page(), product(), product({ title: 'Tee', ...over })).context, target, nameChange)).rejects.toMatchObject(unexpected);
  });

  it('rejects a product missing categories on read or save when the category list is empty', async () => {
    const unexpected = { name: 'CustomerServiceError', code: 'server', message: 'unexpected response', status: 200 };
    await expect(edit.read(fixture(page([]), product({ categories: undefined })).context, target)).rejects.toMatchObject(unexpected);
    const { context } = fixture(page([]), product({ categories: [] }), product({ title: 'Tee', categories: undefined }));
    await expect(edit.update(context, target, nameChange)).rejects.toMatchObject(unexpected);
  });

  it.each([
    { name: 'no list', body: { count: 0 } }, { name: 'no count', body: { product_categories: [] } }, { name: 'a null row', body: { product_categories: [null], count: 1 } },
    { name: 'a row without a name', body: { product_categories: [{ id: 'a' }], count: 1 } },
  ])('rejects a category page with $name', async ({ body }) => {
    await expect(edit.read(fixture(Response.json(body)).context, target)).rejects.toMatchObject({ message: 'unexpected response', status: 200 });
  });

  it.each([{ row: 'R12', status: 401, error: { name: 'ConnectorUnauthorizedError', status: 401 } }, { row: 'R13', status: 500, error: { code: 'server', status: 500 } }])(
    '$row: rejects a category page answered with $status', async ({ status, error }) => {
      const { context, requests } = fixture(new Response(null, { status }));
      await expect(edit.read(context, target)).rejects.toMatchObject(error);
      expect(requests()).toEqual([READ[0]]);
    });

  it('R14: rejects a product the store account may not read', async () => {
    const { context, requests } = fixture(page(), new Response(null, { status: 403 }));
    await expect(edit.read(context, target)).rejects.toMatchObject({ name: 'ConnectorUnauthorizedError', status: 403 });
    expect(requests()).toEqual(READ);
  });
});
