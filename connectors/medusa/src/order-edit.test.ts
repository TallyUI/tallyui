import { describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type SyncContext } from '@tallyui/core';
import { createMedusaAdminUserConnector, createMedusaConnector, medusaOrderEdit as edit } from './index';
import fixture from './order-edit.fixture.json';

const baseUrl = 'https://medusa.test';
const orderId = fixture.read301.body.order.id;
const address = { firstName: 'POS', lastName: 'Walk-in', address1: 'Ladenstr. 1', city: 'Berlin', postcode: '10115', country: 'DE' };
const billing = { field: 'billingAddress', from: address, to: { ...address, city: 'Potsdam' } } as const;
const statusRow = (value: string, label: string) => ({ value: { value, label, options: [] }, reason: 'Change the status in Medusa Admin' });
const fresh = { billingAddress: address, shippingAddress: address, readOnly: { status: statusRow('completed', 'Completed') } };
const canceled = "Canceled orders can't be edited";

function setup(...entries: { status: number; body: unknown }[]) {
  const send = vi.fn<typeof fetch>();
  for (const { status, body } of entries) send.mockResolvedValueOnce(Response.json(body, { status }));
  const context: SyncContext = { connectorId: 'medusa', baseUrl, headers: { Authorization: 'Bearer admin' }, signal: new AbortController().signal, fetch: send };
  const posts = () => send.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init?.body)));
  return { context, send, posts };
}

describe('Medusa order edit', () => {
  it('reads both addresses and shows the status only as read-only', async () => {
    const { context, send } = setup(fixture.read301);
    expect(await edit.read(context, 'test/301')).toStrictEqual(fresh);
    expect(send).toHaveBeenCalledWith(`${baseUrl}/admin/orders/test%2F301?fields=id,status,billing_address.*,shipping_address.*`, {
      method: 'GET', headers: context.headers, signal: context.signal,
    });
  });

  it('shows both addresses as read-only on a canceled order', async () => {
    const { context } = setup(fixture.readCanceled);
    expect(await edit.read(context, fixture.readCanceled.body.order.id)).toStrictEqual({ readOnly: {
      billingAddress: { value: address, reason: canceled }, shippingAddress: { value: address, reason: canceled },
      status: statusRow('canceled', 'Canceled'),
    } });
  });

  it('does not offer to add a missing billing address', async () => {
    const { context } = setup(fixture.readNoBilling);
    const snapshot = await edit.read(context, fixture.readNoBilling.body.order.id);
    expect(snapshot).not.toHaveProperty('billingAddress');
    expect(snapshot?.shippingAddress).toMatchObject({ firstName: 'Tomás', country: 'DE' });
    expect(snapshot?.readOnly?.billingAddress).toStrictEqual({ value: {}, reason: 'No billing address on this order' });
  });

  it('reads a missing order as null', async () => {
    const { context } = setup(fixture.readNotFound);
    expect(await edit.read(context, 'missing')).toBeNull();
  });

  it('replaces only the billing address, clearing absent parts and omitting country', async () => {
    const { context, send, posts } = setup(fixture.read301, fixture.billingSaved);
    expect(await edit.update(context, orderId, billing)).toStrictEqual({ status: 'saved', snapshot: { ...fresh, billingAddress: billing.to } });
    expect(send).toHaveBeenNthCalledWith(2, `${baseUrl}/admin/orders/${orderId}`, expect.objectContaining({
      method: 'POST', headers: { ...context.headers, 'Content-Type': 'application/json' }, signal: context.signal,
    }));
    expect(posts()).toStrictEqual([{ billing_address: {
      first_name: 'POS', last_name: 'Walk-in', company: '', address_1: 'Ladenstr. 1', address_2: '',
      city: 'Potsdam', province: '', postal_code: '10115', phone: '',
    } }]);
  });

  it('writes only shipping and returns both addresses from the saved order', async () => {
    const { context, posts } = setup(fixture.read301, fixture.shippingSaved);
    const to = { ...address, address1: 'Ladenstr. 2', company: 'Tally GmbH', phone: '+49 30 1234567' };
    expect(await edit.update(context, orderId, { field: 'shippingAddress', from: address, to })).toStrictEqual({
      status: 'saved', snapshot: { ...fresh, billingAddress: billing.to, shippingAddress: to },
    });
    expect(posts()).toStrictEqual([{ shipping_address: {
      first_name: 'POS', last_name: 'Walk-in', company: to.company, address_1: to.address1, address_2: '',
      city: 'Berlin', province: '', postal_code: '10115', phone: to.phone,
    } }]);
  });

  it('refuses a change of billing country without writing', async () => {
    const { context, send, posts } = setup(fixture.read301);
    expect(await edit.update(context, orderId, { ...billing, to: { ...billing.to, country: 'FR' } })).toStrictEqual({
      status: 'refused', code: 'invalid', message: "Medusa can't change an order's country",
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(posts()).toEqual([]);
  });

  it.each(['de', ' de '])('allows the same country %j without sending it', async country => {
    const { context, posts } = setup(fixture.read301, fixture.billingSaved);
    expect((await edit.update(context, orderId, { ...billing, to: { ...billing.to, country } })).status).toBe('saved');
    expect(posts()).toHaveLength(1);
    expect(posts()[0].billing_address).not.toHaveProperty('country_code');
  });

  it('refuses an edit on an already canceled order without writing', async () => {
    const { context, posts } = setup(fixture.readCanceled);
    expect(await edit.update(context, fixture.readCanceled.body.order.id, billing)).toStrictEqual({ status: 'refused', code: 'order_state', message: canceled });
    expect(posts()).toEqual([]);
  });

  it('returns a conflict before checking the country when the stored address changed', async () => {
    const { context, posts } = setup(fixture.read301);
    expect(await edit.update(context, orderId, { ...billing, from: { ...address, city: 'Hamburg' }, to: { ...address, country: 'FR' } })).toStrictEqual({ status: 'conflict', snapshot: fresh });
    expect(posts()).toEqual([]);
  });

  it('does not write when the store already has the requested address', async () => {
    const { context, posts } = setup(fixture.read301);
    expect(await edit.update(context, orderId, { ...billing, from: billing.to, to: address })).toStrictEqual({ status: 'already', snapshot: fresh });
    expect(posts()).toEqual([]);
  });

  it('exposes order edit only on the admin-user connector', () => {
    expect(createMedusaConnector().orderEdit).toBeUndefined();
    expect(createMedusaAdminUserConnector().orderEdit?.fields).toEqual(['billingAddress', 'shippingAddress', 'status']);
  });

  it('reports the store message as invalid when cancellation races the write', async () => {
    const { context } = setup(fixture.read301, fixture.canceled);
    expect(await edit.update(context, orderId, billing)).toStrictEqual({ status: 'refused', code: 'invalid', message: fixture.canceled.body.message });
  });

  it('reports not_found when the write answers 404', async () => {
    const { context } = setup(fixture.read301, fixture.updateNotFound);
    expect(await edit.update(context, orderId, billing)).toMatchObject({ status: 'refused', code: 'not_found' });
  });

  it('reports forbidden when the write answers 403', async () => {
    const { context } = setup(fixture.read301, { status: 403, body: { type: 'forbidden', message: 'Forbidden' } });
    expect(await edit.update(context, orderId, billing)).toMatchObject({ status: 'refused', code: 'forbidden' });
  });

  it('throws an auth error when the write answers 401', async () => {
    const { context } = setup(fixture.read301, { status: 401, body: { type: 'unauthorized', message: 'Unauthorized' } });
    await expect(edit.update(context, orderId, billing)).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
  });

  it('throws on a server error during the write', async () => {
    const { context } = setup(fixture.read301, { status: 500, body: { type: 'server_error', message: 'Server error' } });
    await expect(edit.update(context, orderId, billing)).rejects.toThrow();
  });

  it('throws when the network fails during the write', async () => {
    const { context, send } = setup(fixture.read301);
    send.mockRejectedValueOnce(new Error('offline'));
    await expect(edit.update(context, orderId, billing)).rejects.toThrow();
  });

  it.each(['billingAddress', 'shippingAddress'] as const)('refuses email on %s without making a request', async field => {
    const { context, send } = setup();
    expect(await edit.update(context, orderId, { ...billing, field, to: { ...address, email: 'cashier@example.com' } })).toMatchObject({ status: 'refused', code: 'invalid' });
    expect(send).not.toHaveBeenCalled();
  });

  it('returns a conflict for a change to the read-only status', async () => {
    const { context, posts } = setup(fixture.read301);
    expect(await edit.update(context, orderId, { field: 'status', from: 'completed', to: 'pending' })).toStrictEqual({ status: 'conflict', snapshot: fresh });
    expect(posts()).toEqual([]);
  });
});
