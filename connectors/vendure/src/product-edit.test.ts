import { describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, CustomerServiceError, type ProductEditChange, type SyncContext } from '@tallyui/core';
import { createVendureConnector } from './index';

const edit = createVendureConnector().productEdit!;
const baseUrl = 'https://vendure.test';
const target = { productId: 'prod', variantId: 'var' };
const headers = { Authorization: 'Bearer till' };
const snapshot = { basePrice: { amount: 1500, currency: 'USD', taxInclusive: false }, sku: { value: 'MUG-1' } };
const change = { field: 'basePrice', from: 1500, to: 1250, basis: { currency: 'USD', taxInclusive: false } } as const;
const text = (body: string, status: number) => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });

function fixture(...responses: (Response | Error)[]) {
  const send = vi.fn<typeof fetch>();
  for (const response of responses) {
    if (response instanceof Error) send.mockRejectedValueOnce(response);
    else send.mockResolvedValueOnce(response);
  }
  const controller = new AbortController();
  const context: SyncContext = { connectorId: 'vendure', baseUrl, headers, signal: controller.signal, fetch: send };
  const calls = () => send.mock.calls.map(([url, init]) => ({ url: String(url), method: init?.method, body: init?.body }));
  return { context, send, controller, calls };
}

describe('Vendure product edit', () => {
  it('is defined on the connector', () => {
    expect(createVendureConnector().productEdit).toBeDefined();
  });

  it('reads one target through the plugin route, with the query only for a variant', async () => {
    const { context, send } = fixture(Response.json({ snapshot }), Response.json({ snapshot }));
    expect(await edit.read(context, { productId: 'p 1', variantId: 'v/1' })).toEqual(snapshot);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe('https://vendure.test/tally/v1/products/p%201/edit?variantId=v%2F1');
    expect(init).toMatchObject({ method: 'GET', headers, signal: context.signal });
    await edit.read(context, { productId: 'p 1' });
    expect(send.mock.calls[1][0]).toBe('https://vendure.test/tally/v1/products/p%201/edit');
  });

  it('reads null for a null snapshot and for the plugin\'s coded 404', async () => {
    const { context } = fixture(Response.json({ snapshot: null }),
      Response.json({ code: 'product_not_found', message: 'No product prod in this channel' }, { status: 404 }));
    expect(await edit.read(context, target)).toBeNull();
    expect(await edit.read(context, target)).toBeNull();
  });

  it.each([
    { name: 'an empty object', response: () => Response.json({}, { status: 404 }) },
    { name: 'plain text', response: () => text('Cannot GET /tally/v1/products/prod/edit', 404) },
  ])('fails the read on a 404 without a code: $name', async ({ response }) => {
    const { context } = fixture(response());
    const error = await edit.read(context, target).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CustomerServiceError);
    expect(error).toMatchObject({ code: 'server', status: 404 });
  });

  it.each([
    { name: 'an array', response: () => Response.json([]) },
    { name: 'no snapshot key', response: () => Response.json({}) },
    { name: 'an array snapshot', response: () => Response.json({ snapshot: [] }) },
    { name: 'a string snapshot', response: () => Response.json({ snapshot: 'x' }) },
    { name: 'a body that is not JSON', response: () => text('ok', 200) },
  ])('rejects a malformed 200 read: $name', async ({ response }) => {
    const { context } = fixture(response());
    const error = await edit.read(context, target).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CustomerServiceError);
    expect(error).toMatchObject({ code: 'server', status: 200 });
  });

  const operations = [
    { op: 'read', run: (context: SyncContext) => edit.read(context, target) },
    { op: 'update', run: (context: SyncContext) => edit.update(context, target, change) },
  ];
  const signedOut = () => Response.json({ data: { activeAdministrator: null } });
  const signedIn = () => Response.json({ data: { activeAdministrator: { id: '1' } } });
  it.each(operations.flatMap(({ op, run }) => [
    { op, run, status: 401, probe: signedOut, error: ConnectorUnauthorizedError, expected: { status: 401 } },
    { op, run, status: 403, probe: signedIn, error: ConnectorUnauthorizedError, expected: { status: 403, message: expect.stringContaining('(TallyPosSell, CreateOrder, UpdateCatalog, UpdateProduct)') } },
    { op, run, status: 403, probe: () => text('boom', 500), error: CustomerServiceError, expected: { code: 'server', status: 403 } },
  ]))('$op asks who is signed in on a $status (probe → $error.name)', async ({ run, status, probe, error, expected }) => {
    const { context, calls } = fixture(Response.json({}, { status }), probe());
    const caught = await run(context).catch((thrown: unknown) => thrown);
    expect(caught).toBeInstanceOf(error);
    expect(caught).toMatchObject(expected);
    expect(calls()[1]).toMatchObject({ url: 'https://vendure.test/admin-api', method: 'POST' });
  });

  it('turns a failed fetch into a network error, and rethrows it once the signal aborted', async () => {
    const { context } = fixture(new TypeError('connection reset'));
    const network = await edit.read(context, target).catch((caught: unknown) => caught);
    expect(network).toBeInstanceOf(CustomerServiceError);
    expect(network).toMatchObject({ code: 'network', message: 'connection reset' });
    const abort = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    const aborted = fixture(abort);
    aborted.controller.abort();
    const error = await edit.update(aborted.context, target, change).catch((caught: unknown) => caught);
    expect(error).toBe(abort);
  });

  it('posts the change and the variant exactly as given', async () => {
    const { context, send } = fixture(Response.json({ status: 'saved', snapshot }), Response.json({ status: 'saved', snapshot }));
    await edit.update(context, { productId: 'p 1', variantId: 'v/1' }, change);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe('https://vendure.test/tally/v1/products/p%201/edit');
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, signal: context.signal });
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({ change, variantId: 'v/1' });
    expect(Object.keys(body).sort()).toEqual(['change', 'variantId']);
    expect(Object.keys(body.change).sort()).toEqual(Object.keys(change).sort());
    expect(init?.body).toBe(JSON.stringify({ change, variantId: 'v/1' }));
    await edit.update(context, { productId: 'p 1' }, change);
    const plainBody = JSON.parse(String(send.mock.calls[1][1]?.body));
    expect(plainBody).toEqual({ change });
    expect(Object.keys(plainBody)).toEqual(['change']);
  });

  it.each([
    { status: 'saved', snapshot },
    { status: 'already', snapshot },
    { status: 'conflict', snapshot },
    { status: 'refused', code: 'forbidden', message: 'This till may not edit products' },
    { status: 'refused', code: 'not_found' },
    { status: 'refused', code: 'invalid' },
  ])('passes through the plugin\'s $status $code', async (result) => {
    const { context } = fixture(Response.json({ ...result, extra: 'dropped', at: 1 }));
    expect(await edit.update(context, target, change)).toStrictEqual(result);
  });

  it.each([
    { name: 'saved without a snapshot', body: { status: 'saved' } },
    { name: 'an unknown refusal code', body: { status: 'refused', code: 'nope' } },
    { name: 'an unknown status', body: { status: 'other' } },
  ])('rejects a malformed 200 update: $name', async ({ body }) => {
    const { context } = fixture(Response.json(body));
    await expect(edit.update(context, target, change)).rejects.toMatchObject({ code: 'server', status: 200 });
  });

  it('maps the update route\'s 503, 400 and 404 answers', async () => {
    const message = 'Another sale or edit holds this record; try again';
    const { context } = fixture(Response.json({ code: 'busy', message }, { status: 503 }),
      Response.json({ statusCode: 400, message: 'Unexpected token' }, { status: 400 }),
      Response.json({ code: 'variant_not_found', message: 'No variant' }, { status: 404 }),
      text('Cannot POST', 404));
    const busy = await edit.update(context, target, change).catch((caught: unknown) => caught);
    expect(busy).toBeInstanceOf(CustomerServiceError);
    expect(busy).toMatchObject({ code: 'server', status: 503, message });
    expect(await edit.update(context, target, change)).toEqual({ status: 'refused', code: 'invalid', message: 'Unexpected token' });
    expect(await edit.update(context, target, change)).toEqual({ status: 'refused', code: 'not_found' });
    await expect(edit.update(context, target, change)).rejects.toMatchObject({ code: 'server', status: 404 });
  });

  it.each<ProductEditChange>([
    { field: 'salePrice', from: null, to: 800, basis: { currency: 'USD', taxInclusive: false } },
    { field: 'categories', from: [], to: ['col'] },
    { field: 'meta', key: 'note', from: null, to: 'x' },
  ])('decides $field from a fresh read without posting', async (unsupported) => {
    const { context, calls } = fixture(Response.json({ snapshot }));
    expect(await edit.update(context, target, unsupported)).toEqual({ status: 'conflict', snapshot });
    expect(calls()).toEqual([{ url: 'https://vendure.test/tally/v1/products/prod/edit?variantId=var', method: 'GET', body: undefined }]);
  });
});
