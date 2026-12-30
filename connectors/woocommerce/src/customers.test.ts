import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, CustomerServiceError, CustomerTaxIdsChangedError, type CustomerInput, type CustomerPatch, type CustomerSort, type CustomerTaxId } from '@tallyui/core';
import { createWooCustomers, toWooCustomer } from './customers';
import { createWooCommerceConnector, WooTillUpdateRequiredError, WooTokenRefusedError } from './index';
import search from './__tests__/fixtures/customers-1.10.20/search-name-first.json';
import noMatches from './__tests__/fixtures/customers-1.10.20/search-nomatch.json';
import included from './__tests__/fixtures/customers-1.10.20/search-include.json';
import createRequest from './__tests__/fixtures/customers-1.10.20/push-customers-create-request.json';
import created from './__tests__/fixtures/customers-1.10.20/push-customers-create-response.json';
import existing from './__tests__/fixtures/customers-1.10.20/push-customers-same-record-new-mutation-response.json';
import duplicate from './__tests__/fixtures/customers-1.10.20/push-customers-dup-email-response.json';
import emailed from './__tests__/fixtures/customers-1.10.20/order-email-118-response.json';
import unknownOrder from './__tests__/fixtures/customers-1.10.20/order-email-unknown-order-response.json';

const context = {
  connectorId: 'woocommerce', baseUrl: 'https://woo.test/wp-json/wcpos/v2',
  headers: { Authorization: 'Bearer woo-token' }, signal: new AbortController().signal,
};
const input = {
  email: 'g4-fixture-1791256221@example.invalid', firstName: 'Gee', lastName: 'Four',
  phone: '555-0144', company: 'Fourfold Supplies',
};
// The recorded billing carries the contact fields, all address fields blank; the recorded shipping is all blank.
const recordedBilling = { firstName: 'Gee', lastName: 'Four', company: input.company, email: input.email, phone: input.phone };
const customer = { id: '3', name: 'Gee Four', ...input, billing: recordedBilling, createdAt: `${search[0]!.date_created_gmt}Z`,
  username: search[0]!.username, role: search[0]!.role, modifiedAt: `${search[0]!.date_modified_gmt}Z` };
const { createdAt: _undated, username: _noLogin, role: _noRole, modifiedAt: _unmodified, ...undatedCustomer } = customer;
const customers = createWooCustomers({ newId: () => createRequest.mutationId });
// Hand-built from a recorded 1.10.20 row; recorded rows have every address key, with only billing's contact fields filled.
// Only existing keys are filled (one set to null); no key the recorded row lacks is added.
const addressedRow = {
  ...search[0]!,
  billing: { ...search[0]!.billing, address_1: '1 Park Row', city: 'Leeds', postcode: 'LS1 5AB', country: 'GB' },
  shipping: {
    ...search[0]!.shipping, first_name: 'Gee', last_name: 'Four', address_1: '2 Dock St', city: 'Leeds', postcode: 'LS10 1JF',
    country: 'GB', state: null, phone: '0113 496 0000',
  },
};

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('WooCommerce customers', () => {
  it('maps the recorded search and sends the trimmed query with customer role and session auth', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(search));
    await expect(customers.searchCustomers(context, '  Gee  ')).resolves.toStrictEqual([customer]);
    expect(spy).toHaveBeenCalledExactlyOnceWith(`${context.baseUrl}/customers?search=Gee&role=customer&per_page=20`, {
      method: 'GET', headers: context.headers, signal: context.signal,
    });
  });

  it.each([[500, 50], [0, 1]])('clamps limit %i to %i', async (limit, perPage) => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(noMatches));
    await customers.searchCustomers(context, 'Gee & Four', { limit });
    const url = new URL(spy.mock.calls[0]![0] as string);
    expect(Object.fromEntries(url.searchParams)).toStrictEqual({ search: 'Gee & Four', role: 'customer', per_page: String(perPage) });
  });

  it.each([['an empty', ''], ['a whitespace', ' \t\n ']])('lists the first page by last name for %s query', async (_, query) => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(search));
    await expect(customers.searchCustomers(context, query)).resolves.toStrictEqual([customer]);
    expect(spy).toHaveBeenCalledExactlyOnceWith(`${context.baseUrl}/customers?role=customer&per_page=20&orderby=last_name&order=asc`, {
      method: 'GET', headers: context.headers, signal: context.signal,
    });
  });

  it.each([[500, 50], [0, 1]])('clamps limit %i to %i for an empty query', async (limit, perPage) => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(noMatches));
    await customers.searchCustomers(context, ' ', { limit });
    const url = new URL(spy.mock.calls[0]![0] as string);
    expect(Object.fromEntries(url.searchParams)).toStrictEqual({ role: 'customer', per_page: String(perPage), orderby: 'last_name', order: 'asc' });
  });

  it('returns the recorded empty search result', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(noMatches));
    await expect(customers.searchCustomers(context, 'no match')).resolves.toStrictEqual([]);
  });

  it('gets the matching customer through include with all roles', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(included));
    await expect(customers.getCustomer(context, '3')).resolves.toStrictEqual(customer);
    expect(spy).toHaveBeenCalledExactlyOnceWith(`${context.baseUrl}/customers?include=3&per_page=1&role=all`, {
      method: 'GET', headers: context.headers, signal: context.signal,
    });
  });

  it.each([[noMatches], [included]])('returns null when no row matches the requested id', async (body) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(body));
    await expect(customers.getCustomer(context, '99')).resolves.toBeNull();
  });

  it('does not request a non-numeric customer id', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    await expect(customers.getCustomer(context, 'abc')).resolves.toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([[201, created], [200, existing]] as const)('creates or returns the recorded customer at HTTP %i', async (status, body) => {
    const newId = vi.fn().mockReturnValueOnce(createRequest.mutationId).mockReturnValueOnce(createRequest.recordId);
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(body, { status }));
    await expect(createWooCustomers({ newId }).createCustomer(context, input)).resolves.toStrictEqual(customer);
    expect(newId).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenCalledExactlyOnceWith(`${context.baseUrl}/push/customers`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...context.headers }, signal: context.signal,
      body: expect.any(String),
    });
    expect(JSON.parse(spy.mock.calls[0]![1]!.body as string)).toStrictEqual(createRequest);
    expect(createRequest.payload).not.toHaveProperty('password');
  });

  it('omits empty fields when creating with only an email', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(created, { status: 201 }));
    await customers.createCustomer(context, { email: input.email, firstName: '', lastName: '', phone: '', company: '' });
    expect(JSON.parse(spy.mock.calls[0]![1]!.body as string).payload).toStrictEqual({ email: input.email, billing: { email: input.email } });
  });

  describe('createCustomer with addresses and tax ids', () => {
    const own = { first_name: 'Gee', last_name: 'Four', email: input.email };
    const contact = { phone: input.phone, company: input.company };
    const address = { address1: '1 Main St', city: 'Perth', country: 'AU' };
    const wooAddress = { address_1: '1 Main St', city: 'Perth', country: 'AU' };
    async function create(extra: Partial<CustomerInput>) {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(created, { status: 201 }));
      await customers.createCustomer(context, { ...input, ...extra });
      const body = spy.mock.lastCall![1]!.body as string;
      return { body, payload: JSON.parse(body).payload };
    }

    it('C1: sends the billing address with the customer\'s own names, email, phone and company', async () => {
      const { payload } = await create({ billing: { ...address, address2: '', state: '', firstName: '', email: '' } });
      expect(payload).toStrictEqual({ ...own, billing: { ...own, ...contact, ...wooAddress } });
    });

    it('C2: keeps the billing address\'s own names and email, beside the customer\'s at top level', async () => {
      const { payload } = await create({ billing: { ...address, firstName: 'Acc', lastName: 'Ounts', email: 'accounts@example.invalid' } });
      expect(payload).toStrictEqual({
        ...own, billing: { ...contact, ...wooAddress, first_name: 'Acc', last_name: 'Ounts', email: 'accounts@example.invalid' },
      });
    });

    it.each([
      ['the input\'s over the address\'s', {}, contact],
      ['the address\'s with the input\'s absent', { phone: undefined, company: undefined }, { phone: '555-0001', company: 'Billed Ltd' }],
      ['the address\'s with the input\'s empty', { phone: '', company: '' }, { phone: '555-0001', company: 'Billed Ltd' }],
    ])('C3: sends the phone and company: %s', async (_name, extra, expected) => {
      const { payload } = await create({ ...extra, billing: { ...address, phone: '555-0001', company: 'Billed Ltd' } });
      expect(payload.billing).toStrictEqual({ ...own, ...wooAddress, ...expected });
    });

    it('C4: sends only the filled shipping fields, without an email key', async () => {
      const { payload } = await create({ shipping: { ...address, firstName: 'Dock', phone: '555-0002', address2: '', state: '', email: '' } });
      expect(payload.shipping).toStrictEqual({ ...wooAddress, first_name: 'Dock', phone: '555-0002' });
    });

    it.each([[{}], [{ firstName: '', address1: '', city: '', country: '', email: '' }]])('C5: sends no shipping for %j', async (shipping) => {
      expect((await create({ shipping })).payload).toStrictEqual(createRequest.payload);
    });

    it('C6: sends the tax ids in order, under the names the update uses', async () => {
      const taxIds = [{ type: 'au_abn', value: '51824753556', country: 'AU' }, { type: 'other', value: 'R-1', label: 'Ref' }];
      expect((await create({ taxIds })).payload).toStrictEqual({ ...createRequest.payload, tax_ids: taxIds });
    });

    it('C7: sends no tax_ids for an empty list', async () => {
      expect((await create({ taxIds: [] })).payload).not.toHaveProperty('tax_ids');
    });

    it('C8: refuses a shipping email without a request', async () => {
      const spy = vi.spyOn(globalThis, 'fetch');
      const result = customers.createCustomer(context, { ...input, shipping: { ...address, email: 'ship@example.invalid' } });
      await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
      await expect(result).rejects.toMatchObject({ code: 'invalid', message: 'WooCommerce shipping addresses have no email' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('C9: sends the same body for an empty billing address as for none', async () => {
      expect((await create({ billing: {} })).body).toBe((await create({})).body);
    });

    it('C10: sends the recorded create request, byte for byte as before addresses', async () => {
      const { mutationId, recordId } = createRequest;
      const names = `"email":"${input.email}","first_name":"Gee","last_name":"Four"`;
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(created, { status: 201 }));
      await createWooCustomers({ newId: vi.fn().mockReturnValueOnce(mutationId).mockReturnValueOnce(recordId) }).createCustomer(context, input);
      expect(spy.mock.calls[0]![1]!.body).toBe(
        `{"mutationId":"${mutationId}","operation":"create","collection":"customers","recordId":"${recordId}","baseRevision":null,`
        + `"payload":{${names},"billing":{${names},"phone":"555-0144","company":"Fourfold Supplies"}}}`,
      );
    });
  });

  it('returns the recorded duplicate-email refusal without retrying', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(duplicate, { status: 400 }));
    await expect(customers.createCustomer(context, input)).rejects.toMatchObject({ code: 'invalid', message: duplicate.message });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('generates RFC 4122 v4 ids by default', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(created, { status: 201 }));
    await createWooCustomers().createCustomer(context, input);
    const body = JSON.parse(spy.mock.calls[0]![1]!.body as string);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(body.mutationId).toMatch(uuid);
    expect(body.recordId).toMatch(uuid);
    expect(body.mutationId).not.toBe(body.recordId);
  });

  it('refuses creation without a random source', async () => {
    vi.stubGlobal('crypto', undefined);
    const spy = vi.spyOn(globalThis, 'fetch');
    await expect(createWooCustomers().createCustomer(context, input)).rejects.toThrow('connector-woocommerce: no random source');
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([false, true])('emails a receipt with saveToBilling=%s', async (saveToBilling) => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(emailed));
    await expect(customers.emailReceipt(context, '118', input.email, saveToBilling ? { saveToBilling } : undefined)).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledExactlyOnceWith(`${context.baseUrl}/orders/118/email`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...context.headers }, signal: context.signal,
      body: JSON.stringify({ email: input.email, ...(saveToBilling ? { save_to: 'billing' } : {}) }),
    });
  });

  it('returns the recorded unknown-order refusal', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(unknownOrder, { status: 404 }));
    await expect(customers.emailReceipt(context, '999999', input.email)).rejects.toMatchObject({ code: 'invalid', message: unknownOrder.message });
  });

  it.each(['x1', '0', '-1', '1.5', '1/2', ''])('refuses invalid order id %s without a request', async (id) => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const result = customers.emailReceipt(context, id, input.email);
    await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
    await expect(result).rejects.toMatchObject({ code: 'invalid' });
    expect(spy).not.toHaveBeenCalled();
  });

  describe('updateCustomer', () => {
    const uuid = '41871a67-ee96-49c9-98a7-21709b44dccc';
    const blankBilling = {
      first_name: '', last_name: '', company: '', address_1: '', address_2: '', city: '', postcode: '', country: '', state: '', email: '', phone: '',
    };
    const { email: _noEmail, ...blankShipping } = blankBilling;
    // Synthetic: the recorded created document with the changed fields, in the push envelope's recorded shape.
    const updated = (changes: object) => Response.json({ document: { ...created.document, ...changes }, currentRevision: 'sha256:next' });
    async function update(patch: Parameters<typeof customers.updateCustomer>[2], changes: object = {}) {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(included)).mockResolvedValueOnce(updated(changes));
      const result = await customers.updateCustomer(context, '3', patch);
      return { spy, result, sent: JSON.parse(spy.mock.calls[1]![1]!.body as string) };
    }

    it('reads the uuid and revision, pushes an update of one scalar and maps the response', async () => {
      const { spy, result, sent } = await update({ firstName: 'Geo' }, { first_name: 'Geo' });
      expect(result).toStrictEqual({ ...customer, firstName: 'Geo', name: 'Geo Four' });
      expect(spy).toHaveBeenNthCalledWith(1, `${context.baseUrl}/customers?include=3&per_page=1&role=all`, {
        method: 'GET', headers: context.headers, signal: context.signal,
      });
      expect(spy).toHaveBeenNthCalledWith(2, `${context.baseUrl}/push/customers`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...context.headers }, signal: context.signal, body: expect.any(String),
      });
      expect(sent).toStrictEqual({
        mutationId: createRequest.mutationId, operation: 'update', collection: 'customers', recordId: uuid,
        baseRevision: included[0]!._rxdb_revision, payload: { first_name: 'Geo' },
      });
    });

    it('sends only the fields given', async () => {
      const { sent } = await update({ lastName: 'Five', email: 'five@example.invalid', company: 'Five Ltd' });
      expect(sent.payload).toStrictEqual({ last_name: 'Five', email: 'five@example.invalid', billing: { company: 'Five Ltd' } });
    });

    it('replaces billing whole, with the scalar phone over it', async () => {
      const { sent } = await update({ billing: { address1: '1 Main St', city: 'Perth', country: 'AU', phone: '555-0001' }, phone: '555-0100' });
      expect(sent.payload).toStrictEqual({ billing: { ...blankBilling, address_1: '1 Main St', city: 'Perth', country: 'AU', phone: '555-0100' } });
    });

    it('replaces shipping whole, without an email key', async () => {
      const { sent } = await update({ shipping: { firstName: 'Gee', address2: 'Unit 4', postcode: '6000' } });
      expect(sent.payload).toStrictEqual({ shipping: { ...blankShipping, first_name: 'Gee', address_2: 'Unit 4', postcode: '6000' } });
    });

    it('pushes a read address back unchanged, with blank only where the row was blank or null', async () => {
      const read = toWooCustomer(addressedRow);
      const { sent } = await update({ billing: read.billing!, shipping: read.shipping! });
      const asStored = (row: Record<string, string | null>) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value ?? '']));
      expect(sent.payload).toStrictEqual({ billing: asStored(addressedRow.billing), shipping: asStored(addressedRow.shipping) });
    });

    it.each([
      [[{ type: 'au_abn', value: '51824753556', country: 'AU' }, { type: 'other', value: 'R-1', label: 'Ref' }]],
      [[]],
    ])('replaces tax ids with %j', async (taxIds) => {
      const { sent } = await update({ taxIds });
      expect(sent.payload).toStrictEqual({ tax_ids: taxIds });
    });

    it('returns the read customer without a push for an empty patch', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(included));
      await expect(customers.updateCustomer(context, '3', {})).resolves.toStrictEqual(customer);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['an unknown id', '99', noMatches], ['an id the read leaves out', '99', included],
    ])('refuses %s as invalid without a push', async (_name, id, body) => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(body));
      await expect(customers.updateCustomer(context, id, { firstName: 'Geo' })).rejects.toMatchObject({ code: 'invalid', message: 'Unknown customer' });
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a non-numeric id', 'abc', { firstName: 'Geo' }, 'Unknown customer'],
      ['a shipping email', '3', { shipping: { email: 'ship@example.invalid' } }, 'WooCommerce shipping addresses have no email'],
    ])('refuses %s without a request', async (_name, id, patch, message) => {
      const spy = vi.spyOn(globalThis, 'fetch');
      await expect(customers.updateCustomer(context, id, patch)).rejects.toMatchObject({ code: 'invalid', message });
      expect(spy).not.toHaveBeenCalled();
    });

    it('refuses a row without a WCPOS uuid as an unexpected response', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([{ ...included[0], meta_data: [] }]));
      await expect(customers.updateCustomer(context, '3', { firstName: 'Geo' })).rejects.toMatchObject({ code: 'server', message: 'unexpected response' });
    });

    it.each([
      ['a refused patch', Response.json(duplicate, { status: 400 }), { code: 'invalid', message: duplicate.message, status: 400 }],
      ['a 5xx', Response.json({ message: 'Store error' }, { status: 500 }), { code: 'server', message: 'HTTP 500', status: 500 }],
      ['a 409 stale revision', Response.json({ current: created.document }, { status: 409 }), { code: 'server', status: 409 }],
    ])('classifies %s on the push', async (_name, response, error) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(included)).mockResolvedValueOnce(response);
      const result = customers.updateCustomer(context, '3', { email: 'taken@example.invalid' });
      await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
      await expect(result).rejects.toMatchObject(error);
    });

    it('classifies a push 401 as unauthorized and a push network failure as network', async () => {
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json(included)).mockResolvedValueOnce(Response.json({}, { status: 401 }))
        .mockResolvedValueOnce(Response.json(included)).mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(customers.updateCustomer(context, '3', { firstName: 'Geo' })).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
      await expect(customers.updateCustomer(context, '3', { firstName: 'Geo' })).rejects.toMatchObject({ code: 'network', status: undefined });
    });
  });

  it('maps billing fallbacks, optional fields and the display-name priority', () => {
    expect(toWooCustomer({ id: 3, first_name: '', last_name: null, email: '', billing: search[0]!.billing })).toStrictEqual(undatedCustomer);
    expect(toWooCustomer({ id: 3, first_name: 'Top', last_name: 'Level', email: 'top@example.invalid', billing: search[0]!.billing }))
      .toStrictEqual({ ...undatedCustomer, firstName: 'Top', lastName: 'Level', name: 'Top Level', email: 'top@example.invalid' });
    expect(toWooCustomer({ id: 3, email: input.email, billing: { company: input.company } }))
      .toStrictEqual({ id: '3', name: input.company, email: input.email, company: input.company, billing: { company: input.company } });
    expect(toWooCustomer({ id: 3, email: input.email })).toStrictEqual({ id: '3', name: input.email, email: input.email });
    expect(toWooCustomer({ id: 3, first_name: '', billing: { phone: '', company: '' } })).toStrictEqual({ id: '3', name: '3' });
  });

  it('maps the filled billing and shipping fields under CustomerAddress names', () => {
    const mapped = toWooCustomer(addressedRow);
    expect(mapped.billing).toStrictEqual({
      firstName: 'Gee', lastName: 'Four', company: input.company, address1: '1 Park Row', city: 'Leeds', postcode: 'LS1 5AB', country: 'GB',
      email: input.email, phone: input.phone,
    });
    expect(mapped.shipping).toStrictEqual({ firstName: 'Gee', lastName: 'Four', address1: '2 Dock St', city: 'Leeds', postcode: 'LS10 1JF', country: 'GB', phone: '0113 496 0000' });
    // The recorded row as captured: billing keeps only its non-empty contact fields; the all-blank shipping maps to no key.
    const captured = toWooCustomer(search[0]!);
    expect(captured.billing).toStrictEqual(recordedBilling);
    expect('shipping' in captured).toBe(false);
  });

  it('leaves out an all-blank billing and never reads a shipping email', () => {
    const blank = { first_name: '', last_name: null, company: '', address_1: '', address_2: null, city: '', postcode: 6000 as unknown as string,
      country: '', state: '', email: '', phone: null };
    expect('billing' in toWooCustomer({ id: 3, billing: blank })).toBe(false);
    const shippingWithEmail = { city: 'Leeds', email: 'ship@example.invalid' };
    expect(toWooCustomer({ id: 3, shipping: shippingWithEmail }).shipping).toStrictEqual({ city: 'Leeds' });
    const emailOnly = { city: '', email: 'ship@example.invalid' };
    expect('shipping' in toWooCustomer({ id: 3, shipping: emailOnly })).toBe(false);
  });

  it('maps date_created_gmt to a UTC createdAt', () => {
    expect(toWooCustomer({ id: 3, date_created_gmt: '2026-10-06T03:10:29' })).toStrictEqual({ id: '3', name: '3', createdAt: '2026-10-06T03:10:29Z' });
  });

  it.each([
    ['null', null], ['empty', ''], ['space-separated', '2026-10-06 03:10:29'], ['offset', '2026-10-06T03:10:29+00:00'], ['absent', undefined],
  ])('leaves createdAt out for a %s date_created_gmt', (_name, date) => {
    expect(toWooCustomer(date === undefined ? { id: 3 } : { id: 3, date_created_gmt: date })).not.toHaveProperty('createdAt');
  });

  it('R1: maps the username, role and date_modified_gmt', () => {
    expect(toWooCustomer({ id: 3, username: 'gee', role: 'shop_manager', date_modified_gmt: '2026-11-06T03:10:29' }))
      .toStrictEqual({ id: '3', name: '3', username: 'gee', role: 'shop_manager', modifiedAt: '2026-11-06T03:10:29Z' });
  });

  it.each([[null], [''], ['2026-11-06T03:10:29+00:00'], ['2026-11-06 03:10:29']])(
    'R2: leaves out an empty username, a null role and a date_modified_gmt of %j', (date) => {
      expect(toWooCustomer({ id: 3, username: '', role: null, date_modified_gmt: date })).toStrictEqual({ id: '3', name: '3' });
    },
  );

  describe('tax ids', () => {
    const abn = { type: 'au_abn', value: '51824753556' };
    const taxIdsOf = (tax_ids: unknown) => toWooCustomer({ id: 3, tax_ids }).taxIds;
    // Synthetic: a recorded row with the tax ids as WCPOS 2.0.11 answers them.
    const stored = [
      { type: 'eu_vat', value: 'DE123456789', country: 'DE', label: null, verified: null },
      { type: 'other', value: 'R-1', country: null, label: 'Ref', verified: null },
    ];
    const read = [{ type: 'eu_vat', value: 'DE123456789', country: 'DE' }, { type: 'other', value: 'R-1', label: 'Ref' }];
    const row = { ...included[0]!, tax_ids: stored };
    const echo = () => Response.json({ document: { ...created.document, tax_ids: stored }, currentRevision: 'sha256:next' });

    it('R3: leaves out a null country and label', () => {
      expect(taxIdsOf([{ ...abn, country: null, label: null, verified: null }])).toStrictEqual([abn]);
    });

    it('R4: upper-cases the country, trims, keeps the label and leaves out verified', () => {
      expect(taxIdsOf([{ type: ' au_abn ', value: ' 51824753556 ', country: 'au', label: ' Head office ', verified: { status: 'valid' } }]))
        .toStrictEqual([{ ...abn, country: 'AU', label: 'Head office' }]);
    });

    it.each([[null], ['au_abn'], [{ type: 'au_abn' }], [{ type: 'au_abn', value: '   ' }], [{ type: 'au_abn', value: 51824753556 }], [{ type: ' ', value: '1' }]])(
      'R5: leaves out the malformed entry %j beside a good one', (entry) => {
        expect(taxIdsOf([entry, abn])).toStrictEqual([abn]);
        expect(toWooCustomer({ id: 3, tax_ids: [entry] })).not.toHaveProperty('taxIds');
      },
    );

    it.each([['GBR'], ['']])('R6: keeps an entry without its country %j', (country) => {
      expect(taxIdsOf([{ ...abn, country }])).toStrictEqual([abn]);
    });

    it.each([[[]], [null], [undefined], [{ 0: abn }]])('R7: has no taxIds key for tax_ids %j', (tax_ids) => {
      expect(toWooCustomer({ id: 3, tax_ids })).not.toHaveProperty('taxIds');
      expect(toWooCustomer({ id: 3 })).not.toHaveProperty('taxIds');
    });

    it('R8: keeps every entry in order, however many or long', () => {
      const many = Array.from({ length: 12 }, (_, index) => ({ type: 'other', value: index === 5 ? 'V'.repeat(80) : `R-${12 - index}` }));
      expect(taxIdsOf(many)).toStrictEqual(many);
    });

    it('R9: an update sends the read list back as the store holds it', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => (init?.method === 'POST' ? echo() : Response.json([row])));
      const { taxIds } = (await customers.getCustomer(context, '3'))!;
      await customers.updateCustomer(context, '3', { taxIds });
      expect(JSON.parse(spy.mock.lastCall![1]!.body as string).payload).toStrictEqual({
        tax_ids: stored.map((entry) => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== null))),
      });
    });

    it('R10: a search page, a read, a create echo and an update echo all carry them', async () => {
      // The read before the update has none, so the update's can only come from its echo.
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([row])).mockResolvedValueOnce(Response.json([row]))
        .mockResolvedValueOnce(echo()).mockResolvedValueOnce(Response.json(included)).mockResolvedValueOnce(echo());
      expect((await customers.searchCustomersPage(context, 'Gee')).customers[0]!.taxIds).toStrictEqual(read);
      expect((await customers.getCustomer(context, '3'))!.taxIds).toStrictEqual(read);
      expect((await customers.createCustomer(context, input)).taxIds).toStrictEqual(read);
      expect((await customers.updateCustomer(context, '3', { firstName: 'Gee' })).taxIds).toStrictEqual(read);
    });
  });

  describe('unlisted customer tax ids', () => {
    const listed = { type: 'eu_vat', value: 'DE111111111', country: 'DE' };
    const changed = { ...listed, value: 'DE222222222' };
    const hidden = { type: 'other', value: 'DE888888888' };
    const vat = { key: 'billing_vat_number', value: hidden.value };
    const meta = included[0]!.meta_data;
    const row = { ...included[0]!, tax_ids: [listed], meta_data: [vat, ...meta] };
    const echo = (document: object) => Response.json({ document, currentRevision: 'sha256:next' });

    async function refused(fresh: object, patch: CustomerPatch, stored: CustomerTaxId[]) {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([fresh])).mockResolvedValueOnce(echo(fresh));
      const result = customers.updateCustomer(context, '3', patch);
      await expect(result).rejects.toBeInstanceOf(CustomerTaxIdsChangedError);
      await expect(result).rejects.toMatchObject({ code: 'invalid' });
      await expect(result).rejects.toHaveProperty('taxIds', stored);
      expect(spy).toHaveBeenCalledExactlyOnceWith(`${context.baseUrl}/customers?include=3&per_page=1&role=all`, {
        method: 'GET', headers: context.headers, signal: context.signal,
      });
    }

    async function sent(fresh: object, patch: CustomerPatch) {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([fresh])).mockResolvedValueOnce(echo(fresh));
      await customers.updateCustomer(context, '3', patch);
      expect(spy.mock.calls.map(([, init]) => init?.method)).toStrictEqual(['GET', 'POST']);
      const body = JSON.parse(spy.mock.lastCall![1]!.body as string);
      expect(body).not.toHaveProperty('seenTaxIds');
      return body.payload;
    }

    it.each([[[]], [[changed]]])('H1: refuses to replace an unseen number with %j', async (taxIds) => {
      await refused(row, { taxIds }, [listed, hidden]);
    });

    it.each([[[]], [[changed]]])('H2: sends only %j after seeing both numbers in reverse order', async (taxIds) => {
      expect(await sent(row, { taxIds, seenTaxIds: [hidden, listed] })).toStrictEqual({ tax_ids: taxIds });
    });

    it('H3: refuses when only the listed number was seen', async () => {
      await refused(row, { taxIds: [], seenTaxIds: [listed] }, [listed, hidden]);
    });

    it.each([listed.value, 'de 111 111 111', undefined])('H4: accepts matching or absent metadata %j', async (value) => {
      const meta_data = value === undefined ? meta : [...meta, { key: 'vat_number', value }];
      expect(await sent({ ...row, meta_data }, { taxIds: [] })).toStrictEqual({ tax_ids: [] });
    });

    it.each([
      { tax_ids: [changed], seenTaxIds: [listed] },
      { tax_ids: [], seenTaxIds: [listed] },
      { tax_ids: [listed], seenTaxIds: [] },
    ])('H5: refuses a changed, removed or added number %j', async ({ tax_ids, seenTaxIds }) => {
      await refused({ ...row, tax_ids, meta_data: meta }, { taxIds: [changed], seenTaxIds }, tax_ids);
    });

    it('H6: sends a new number when both lists were empty', async () => {
      expect(await sent(included[0]!, { taxIds: [listed], seenTaxIds: [] })).toStrictEqual({ tax_ids: [listed] });
    });

    it.each([{}, { seenTaxIds: [listed] }])('H7: sends only the name with %j', async (patch) => {
      expect(await sent(row, { firstName: 'Geo', ...patch })).toStrictEqual({ first_name: 'Geo' });
    });

    it.each([
      { tax_ids: undefined }, { tax_ids: undefined, seenTaxIds: [listed] },
      { tax_ids: null }, { tax_ids: null, seenTaxIds: [] },
    ])('H8: sends the list when the store supplies no array %j', async ({ tax_ids, ...patch }) => {
      expect(await sent({ ...row, tax_ids }, { taxIds: [changed], ...patch })).toStrictEqual({ tax_ids: [changed] });
    });

    it('H9: ignores numbers outside the customer tax keys', async () => {
      const meta_data = [{ key: 'billing_phone', value: hidden.value }, ...meta, { key: 'my_vat', value: hidden.value }];
      expect(await sent({ ...row, meta_data }, { taxIds: [] })).toStrictEqual({ tax_ids: [] });
    });

    it.each(['888888888', '111111111'])('H10: compares the vat_number in eu_vat_data %s', async (vat_number) => {
      const fresh = { ...row, meta_data: [...meta, { key: 'eu_vat_data', value: { vat_number, country: 'DE' } }] };
      if (vat_number === '888888888') await refused(fresh, { taxIds: [] }, [listed, { type: 'other', value: vat_number }]);
      else expect(await sent(fresh, { taxIds: [] })).toStrictEqual({ tax_ids: [] });
    });

    it.each([
      'eu_vat_data', 'vat_number', 'billing_vat_number', 'billing_eu_vat_number', 'billing_vat', 'vat_id', 'billing_vat_id',
      'billing_cpf', 'billing_cnpj', 'billing_gstin', 'billing_cf', 'billing_codice_fiscale', 'billing_piva', 'billing_partita_iva',
      'billing_nif', 'billing_dni', 'billing_cuit', 'billing_tax_number',
    ])('H11: refuses an unseen number in %s alone', async (key) => {
      const value = key === 'eu_vat_data' ? { vat_number: hidden.value, country: 'DE' } : hidden.value;
      await refused({ ...row, meta_data: [...meta, { key, value }] }, { taxIds: [] }, [listed, hidden]);
    });

    it('H17: gives and names every unlisted number when two are stored', async () => {
      const second = { type: 'other', value: 'IT12345678901' };
      const fresh = { ...row, meta_data: [vat, ...meta, { key: 'billing_piva', value: second.value }] };
      await refused(fresh, { taxIds: [] }, [listed, hidden, second]);
      vi.restoreAllMocks(); // each refusal leaves its unused push answer queued
      await refused(fresh, { taxIds: [], seenTaxIds: [listed, hidden] }, [listed, hidden, second]);
      vi.restoreAllMocks();
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([fresh]));
      expect((await customers.getCustomer(context, '3'))!.unlistedTaxIds).toStrictEqual([hidden, second]);
    });

    it('H12: returns unlisted numbers separately only when the store lists tax ids', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([row]))
        .mockResolvedValueOnce(Response.json([{ ...row, meta_data: meta }]))
        .mockResolvedValueOnce(Response.json([{ ...row, tax_ids: undefined }]));
      const read = await customers.getCustomer(context, '3');
      expect(read!.taxIds).toStrictEqual([listed]);
      expect(read!.unlistedTaxIds).toStrictEqual([hidden]);
      expect(await customers.getCustomer(context, '3')).not.toHaveProperty('unlistedTaxIds');
      const missing = await customers.getCustomer(context, '3');
      expect(missing).not.toHaveProperty('taxIds');
      expect(missing).not.toHaveProperty('unlistedTaxIds');
    });

    it('H13: keeps unlisted numbers out of search and creation', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([row]))
        .mockResolvedValueOnce(echo({ ...created.document, meta_data: row.meta_data }));
      const match = (await customers.searchCustomersPage(context, 'Gee')).customers[0]!;
      expect(match.taxIds).toStrictEqual([listed]);
      expect(match).not.toHaveProperty('unlistedTaxIds');
      const result = await customers.createCustomer(context, input);
      expect(result).not.toHaveProperty('taxIds');
      expect(result).not.toHaveProperty('unlistedTaxIds');
    });

    it('H14: returns unlisted numbers from the update echo or the empty patch read', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(included)).mockResolvedValueOnce(echo(row))
        .mockResolvedValueOnce(Response.json([row]));
      expect((await customers.updateCustomer(context, '3', { firstName: 'Geo' })).unlistedTaxIds).toStrictEqual([hidden]);
      expect((await customers.updateCustomer(context, '3', {})).unlistedTaxIds).toStrictEqual([hidden]);
      expect(spy.mock.calls.map(([, init]) => init?.method)).toStrictEqual(['GET', 'POST', 'GET']);
    });

    it('H15: finds the number past null and non-text metadata keys', async () => {
      const meta_data = [null, { key: 42, value: changed.value }, ...meta, vat];
      await refused({ ...row, meta_data }, { taxIds: [] }, [listed, hidden]);
    });

    it('H16: names the stored numbers or says none remain', () => {
      expect(new CustomerTaxIdsChangedError([listed, hidden]).message)
        .toBe('The store holds other tax IDs for this customer: DE111111111, DE888888888. Nothing was saved.');
      expect(new CustomerTaxIdsChangedError([]).message).toBe('The store no longer holds tax IDs for this customer. Nothing was saved.');
    });

    const german = { type: 'eu_vat', value: 'DE123456789', country: 'DE' };
    const bare = { type: 'other', value: '123456789' };
    const billingVat = (value: string) => ({ key: 'billing_vat_number', value });
    const euVatData = (country?: string) => ({ key: 'eu_vat_data', value: { vat_number: bare.value, ...(country ? { country } : {}) } });
    const stores = (tax_ids: CustomerTaxId[], ...entries: object[]) => ({ ...row, tax_ids, meta_data: [...meta, ...entries] });

    it.each<[string, string, CustomerTaxId, object[], string | undefined]>([
      ['TN1', 'the number without its country letters', german, [billingVat('123456789')], '123456789'],
      ['TN2', 'the same number', german, [billingVat('DE123456789')], undefined],
      ['TN3', 'the letters WCPOS adds when it writes', { ...german, value: '123456789' }, [billingVat('DE123456789')], undefined],
      ['TN4', 'letters on a listed number with no country', bare, [billingVat('DE123456789')], 'DE123456789'],
      ['TN5', 'spaces and lower case', german, [billingVat(' de 123 456 789 ')], undefined],
      ['TN6', 'eu_vat_data with the same country', german, [euVatData('DE')], undefined],
      ['TN7', 'eu_vat_data with another country', german, [euVatData('FR')], '123456789'],
      ['TN8', 'eu_vat_data with no country', german, [euVatData()], '123456789'],
      ['TN9', 'a UK number without its letters', { type: 'gb_vat', value: 'GB123456789', country: 'GB' }, [billingVat('123456789')], '123456789'],
      ['TN10', 'an Italian code without its letters', { type: 'it_cf', value: 'IT12' }, [{ key: 'billing_cf', value: '12' }], '12'],
      ['TN11', 'one number in two keys, once', german, [billingVat('123456789'), { key: 'vat_number', value: '123456789' }], '123456789'],
      ['TN12', 'another number', german, [billingVat('987654321')], '987654321'],
      ['TN19', 'letters WCPOS never adds to a number that is no VAT number', { ...bare, country: 'DE' }, [billingVat('DE123456789')], 'DE123456789'],
      ['TN21', 'the letters WCPOS adds to a UK number', { type: 'gb_vat', value: '123456789', country: 'GB' }, [billingVat('GB123456789')], undefined],
    ])('%s: reads %s', async (_id, _name, id, entries, unlisted) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([stores([id], ...entries)]));
      const read = await customers.getCustomer(context, '3');
      expect(read!.taxIds).toStrictEqual([id]);
      if (unlisted === undefined) expect(read).not.toHaveProperty('unlistedTaxIds');
      else expect(read!.unlistedTaxIds).toStrictEqual([{ type: 'other', value: unlisted }]);
    });

    it('TN13: refuses when the number without its letters was not seen', async () => {
      await refused(stores([german], billingVat(bare.value)), { taxIds: [changed], seenTaxIds: [german] }, [german, bare]);
    });

    it.each([[[german, bare]], [[bare, german]]])('TN14: saves after both forms were seen %j', async (seenTaxIds) => {
      expect(await sent(stores([german], billingVat(bare.value)), { taxIds: [changed], seenTaxIds })).toStrictEqual({ tax_ids: [changed] });
    });

    it('TN15: refuses when the listed number lost its letters', async () => {
      const listedBare = { ...german, value: bare.value };
      await refused(stores([listedBare]), { taxIds: [changed], seenTaxIds: [german] }, [listedBare]);
    });

    it('TN16: saves when the seen number differs by case and spaces', async () => {
      const seenTaxIds = [{ ...german, value: 'de 123456789' }];
      expect(await sent(stores([german]), { taxIds: [changed], seenTaxIds })).toStrictEqual({ tax_ids: [changed] });
    });

    const twice = [german, { type: 'other', value: german.value }];
    it.each([[twice, [german]], [[german], twice]])('TN17: saves when a number is repeated on one side only %j %j', async (tax_ids, seenTaxIds) => {
      expect(await sent(stores(tax_ids), { taxIds: [changed], seenTaxIds })).toStrictEqual({ tax_ids: [changed] });
    });

    it('TN18: without seenTaxIds refuses the tax ids and saves the name', async () => {
      const fresh = stores([german], billingVat(bare.value));
      await refused(fresh, { taxIds: [changed] }, [german, bare]);
      vi.restoreAllMocks(); // the refusal leaves its unused push answer queued
      expect(await sent(fresh, { firstName: 'Geo' })).toStrictEqual({ first_name: 'Geo' });
    });

    it('TN20: saves when the tax ids of a refusal are sent back as seen', async () => {
      const fresh = stores([german], billingVat(bare.value));
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([fresh])).mockResolvedValueOnce(echo(fresh));
      const refusal: unknown = await customers.updateCustomer(context, '3', { taxIds: [changed], seenTaxIds: [german] }).catch((error: unknown) => error);
      if (!(refusal instanceof CustomerTaxIdsChangedError)) throw new Error('The first save was not refused.');
      vi.restoreAllMocks(); // the refusal leaves its unused push answer queued
      expect(await sent(fresh, { taxIds: [changed], seenTaxIds: [...refusal.taxIds] })).toStrictEqual({ tax_ids: [changed] });
    });
  });

  describe('searchCustomersPage', () => {
    const page = (body: unknown, total?: string) => Response.json(body, total === undefined ? {} : { headers: { 'X-WP-Total': total } });
    /** Runs searchCustomersPage, then searchCustomers for the same query, and returns both request URLs. */
    async function urls(query: string, options?: { page?: number; sort?: CustomerSort }) {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(page(search)).mockResolvedValueOnce(page(search));
      await customers.searchCustomersPage(context, query, options);
      await customers.searchCustomers(context, query);
      return [spy.mock.calls[0]![0], spy.mock.calls[1]![0]] as const;
    }

    it('C1: an empty query defaults to last name ascending', async () => {
      const [url] = await urls('');
      expect(url).toBe(`${context.baseUrl}/customers?role=customer&per_page=20&orderby=last_name&order=asc`);
    });

    it('C2: a text query sends no default sort', async () => {
      const [url] = await urls('Gee');
      expect(url).toBe(`${context.baseUrl}/customers?search=Gee&role=customer&per_page=20`);
    });

    it('C3: an empty query can sort by first name descending', async () => {
      const [url] = await urls('', { sort: { field: 'first_name', dir: 'desc' } });
      expect(url).toBe(`${context.baseUrl}/customers?role=customer&per_page=20&orderby=first_name&order=desc`);
    });

    it('C4: a text query can sort by email descending', async () => {
      const [url] = await urls('Gee', { sort: { field: 'email', dir: 'desc' } });
      expect(url).toBe(`${context.baseUrl}/customers?search=Gee&role=customer&per_page=20&orderby=email&order=desc`);
    });

    it.each(['last_name', 'email'] as const)('C5: sends %s unchanged as orderby', async (field) => {
      const [url] = await urls('Gee', { sort: { field, dir: 'asc' } });
      expect(url).toBe(`${context.baseUrl}/customers?search=Gee&role=customer&per_page=20&orderby=${field}&order=asc`);
    });

    it('C6: sends date_created as registered_date descending', async () => {
      const [url] = await urls('', { sort: { field: 'date_created', dir: 'desc' } });
      expect(url).toBe(`${context.baseUrl}/customers?role=customer&per_page=20&orderby=registered_date&order=desc`);
    });

    it('C7: appends page 3 after the sort', async () => {
      const [url] = await urls('Gee', { page: 3, sort: { field: 'first_name', dir: 'asc' } });
      expect(url).toBe(`${context.baseUrl}/customers?search=Gee&role=customer&per_page=20&orderby=first_name&order=asc&page=3`);
    });

    it('C8: searchCustomers sends the same sort and limit as searchCustomersPage', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(page(search)).mockResolvedValueOnce(page(search));
      const options = { limit: 5, sort: { field: 'email', dir: 'desc' } } as const;
      await customers.searchCustomersPage(context, 'Gee', options);
      await customers.searchCustomers(context, 'Gee', options);
      expect(spy.mock.calls[1]![0]).toBe(`${context.baseUrl}/customers?search=Gee&role=customer&per_page=5&orderby=email&order=desc`);
      expect(spy.mock.calls[1]).toStrictEqual(spy.mock.calls[0]);
    });

    it('C9: the connector advertises exactly the four customer sort fields', () => {
      expect(createWooCommerceConnector().customerSorts?.slice().sort()).toStrictEqual(['date_created', 'email', 'first_name', 'last_name']);
    });

    it('resolves the page with the store total, on the searchCustomers request', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(page(search, '5146')).mockResolvedValueOnce(page(search));
      await expect(customers.searchCustomersPage(context, 'Gee')).resolves.toStrictEqual({ customers: [customer], total: 5146 });
      await customers.searchCustomers(context, 'Gee');
      expect(spy.mock.calls[0]).toStrictEqual(spy.mock.calls[1]);
    });

    it.each([['a query', 'Gee'], ['an empty query', ' ']])('appends page=3 as the last param for %s', async (_name, query) => {
      const [paged, plain] = await urls(query, { page: 3 });
      expect(paged).toBe(`${plain}&page=3`);
    });

    it.each([1, 0, -2, NaN, Infinity])('sends no page param for page %s', async (requested) => {
      const [paged, plain] = await urls('Gee', { page: requested });
      expect(paged).toBe(plain);
    });

    it('floors a fractional page', async () => {
      const [paged, plain] = await urls('Gee', { page: 2.7 });
      expect(paged).toBe(`${plain}&page=2`);
    });

    it.each([['missing', undefined], ['empty', ''], ['non-numeric', 'abc'], ['negative', '-1'], ['fractional', '1.5']])(
      'has no total key for a %s X-WP-Total', async (_name, total) => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(page(search, total));
        const result = await customers.searchCustomersPage(context, 'Gee');
        expect('total' in result).toBe(false);
        expect(result.customers).toStrictEqual([customer]);
      },
    );

    it('rejects a non-array body as a server error', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(page({}, '1'));
      const result = customers.searchCustomersPage(context, 'Gee');
      await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
      await expect(result).rejects.toMatchObject({ code: 'server', message: 'unexpected response' });
    });

    it('is on the connector', () => {
      expect(createWooCommerceConnector().searchCustomersPage).toBeTypeOf('function');
    });
  });

  describe('searchCashiers', () => {
    const list = `${context.baseUrl}/customers?roles=administrator%2Cshop_manager%2Ccashier&per_page=20&orderby=last_name&order=asc`;
    const answer = (body: unknown, init?: ResponseInit) => vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(body, init));

    it.each(['', ' \t '])('CS1: no text (%j) lists the staff by last name', async (query) => {
      const spy = answer([]);
      await expect(customers.searchCashiers(context, query)).resolves.toStrictEqual({ cashiers: [] });
      expect(spy).toHaveBeenCalledExactlyOnceWith(list, { method: 'GET', headers: context.headers, signal: context.signal });
    });

    it('CS2: sends the trimmed text with the same roles and sort', async () => {
      const spy = answer([]);
      await customers.searchCashiers(context, '  proof ');
      expect(spy.mock.calls[0]![0]).toBe(list.replace('?', '?search=proof&'));
    });

    it('CS3: caps the limit, floors the page and puts it last', async () => {
      const spy = answer([]);
      await customers.searchCashiers(context, '', { limit: 500, page: 2.7 });
      expect(spy.mock.calls[0]![0]).toBe(`${list.replace('per_page=20', 'per_page=50')}&page=2`);
    });

    it('CS3: sends no page for page 1', async () => {
      const spy = answer([]);
      await customers.searchCashiers(context, '', { page: 1 });
      expect(spy.mock.calls[0]![0]).toBe(list);
    });

    it.each([
      ['both names', { first_name: ' Ada ', last_name: 'Till', billing: { first_name: 'Bill', last_name: 'Payer' }, username: 'ada' }, 'Ada Till'],
      ['only a last name', { first_name: '', last_name: 'Till', billing: { first_name: 'Bill', last_name: 'Payer' } }, 'Till'],
      ['blank names and a billing name', { first_name: ' ', last_name: null, billing: { first_name: 'Bill', last_name: 'Payer' }, username: 'ada' }, 'Bill Payer'],
      ['only a username', { first_name: '', last_name: '', billing: { first_name: '', last_name: ' ' }, username: 'ada', email: 'ada@example.invalid' }, 'ada'],
      ['only an email', { username: ' ', email: 'ada@example.invalid' }, 'ada@example.invalid'],
      ['nothing', { first_name: '', last_name: '', billing: null, username: null, email: '' }, '7'],
    ])('CS4: names a row with %s', async (_name, row, name) => {
      answer([{ id: 7, ...row }]);
      expect((await customers.searchCashiers(context, '')).cashiers[0]!.name).toBe(name);
    });

    it('CS5: gives the id, name and account email and nothing else', async () => {
      answer([
        { ...addressedRow, id: 7, role: 'cashier', tax_ids: [{ type: 'eu_vat', value: 'DE123456789' }], meta_data: [{ key: 'vat_number', value: 'DE1' }] },
        { id: 8, first_name: 'Bo', email: ' ', billing: { email: 'home@example.invalid' } },
      ]);
      await expect(customers.searchCashiers(context, '')).resolves.toStrictEqual({
        cashiers: [{ id: '7', name: 'Gee Four', email: input.email }, { id: '8', name: 'Bo' }],
      });
    });

    it('CS6: keeps a cashier the store answers as a customer', async () => {
      answer([{ id: 7, first_name: 'Ada', role: 'customer' }]);
      await expect(customers.searchCashiers(context, '')).resolves.toStrictEqual({ cashiers: [{ id: '7', name: 'Ada' }] });
    });

    it('CS7: reads the total, and has no total key without the header', async () => {
      answer([], { headers: { 'X-WP-Total': '31' } });
      await expect(customers.searchCashiers(context, '')).resolves.toStrictEqual({ cashiers: [], total: 31 });
      answer([]);
      expect('total' in await customers.searchCashiers(context, '')).toBe(false);
    });

    it('CS8: rejects a body that is not a list', async () => {
      answer({});
      const result = customers.searchCashiers(context, '');
      await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
      await expect(result).rejects.toMatchObject({ code: 'server', message: 'unexpected response' });
    });

    it('CS8: a 403 rejects as it does for searchCustomersPage', async () => {
      answer({}, { status: 403 });
      const cashierError = await customers.searchCashiers(context, '').catch((error: unknown) => error);
      answer({}, { status: 403 });
      const customerError = await customers.searchCustomersPage(context, '').catch((error: unknown) => error);
      expect(cashierError).toBeInstanceOf(ConnectorUnauthorizedError);
      expect(cashierError).toStrictEqual(customerError);
    });

    it('CS9: is on the connector', () => {
      expect(createWooCommerceConnector().searchCashiers).toBeTypeOf('function');
    });
  });

  describe.each([
    ['search', () => customers.searchCustomers(context, 'Gee')],
    ['get', () => customers.getCustomer(context, '3')],
    ['create', () => customers.createCustomer(context, input)],
    ['email', () => customers.emailReceipt(context, '118', input.email)],
    ['update', () => customers.updateCustomer(context, '3', { firstName: 'Gee' })],
  ] as const)('%s errors', (_name, call) => {
    it.each([422, 500])('carries HTTP %i as the error status', async (status) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ message: 'Store error' }, { status }));
      await expect(call()).rejects.toMatchObject({ status });
    });

    it('a network failure has no status', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const error = await call().catch((error: unknown) => error);
      expect(error).toBeInstanceOf(CustomerServiceError);
      expect((error as CustomerServiceError).status).toBeUndefined();
    });

    it.each([401, 403])('preserves unauthorized status %i', async (status) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({}, { status }));
      const result = call();
      await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
      await expect(result).rejects.toMatchObject({ status });
    });

    it.each([
      [403, 'jwt_auth_invalid_token', WooTokenRefusedError],
      [426, 'wcpos_update_required', WooTillUpdateRequiredError],
    ] as const)('preserves HTTP %i code %s', async (status, code, error) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ code }, { status }));
      await expect(call()).rejects.toBeInstanceOf(error);
    });

    it.each([400, 404, 422])('classifies HTTP %i as invalid with a missing message', async (status) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({}, { status }));
      await expect(call()).rejects.toMatchObject({ code: 'invalid', message: `HTTP ${status}` });
    });

    it.each([409, 500])('classifies HTTP %i as server without retrying', async (status) => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ message: 'Store error' }, { status }));
      const result = call();
      await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
      await expect(result).rejects.toMatchObject({ code: 'server', message: `HTTP ${status}` });
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('classifies rejected fetch as network without retrying', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const result = call();
      await expect(result).rejects.toBeInstanceOf(CustomerServiceError);
      await expect(result).rejects.toMatchObject({ code: 'network', message: 'Failed to fetch' });
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('rejects an unexpected success body', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({}));
      await expect(call()).rejects.toMatchObject({ code: 'server', message: 'unexpected response' });
    });
  });

  it('requires HTTP 200 and success === true to confirm receipt email', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ success: false }))
      .mockResolvedValueOnce(Response.json(emailed, { status: 201 }));
    await expect(customers.emailReceipt(context, '118', input.email)).rejects.toMatchObject({ code: 'server' });
    await expect(customers.emailReceipt(context, '118', input.email)).rejects.toMatchObject({ code: 'server' });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('exposes all five customer functions on each connector', () => {
    const connector = createWooCommerceConnector();
    for (const key of ['searchCustomers', 'getCustomer', 'createCustomer', 'updateCustomer', 'emailReceipt'] as const) {
      expect(connector[key]).toBeTypeOf('function');
    }
  });
});
