import { describe, expect, it, vi } from 'vitest';
import type { SyncContext } from '@tallyui/core';
import { createVendureConnector, vendureOrderEdit as edit } from './index';
import fixture from './order-edit.fixture.json';

const baseUrl = 'https://vendure.test';
const orderId = '2';
const address = {
  firstName: 'Bill edit', company: 'Tally Test', address1: 'Hauptstr. 1', address2: 'Hof 2',
  city: 'Berlin', state: 'BE', postcode: '10115', country: 'DE', phone: '+49 30 000000',
};
const shipping = { ...address, firstName: 'Ship edit', address1: 'Lieferweg 5' };
const billing = { field: 'billingAddress', from: address, to: { ...address, city: 'Hamburg' } } as const;
const statusRow = (state: string) => ({ value: { value: state, label: state, options: [] }, reason: 'Change the state in Vendure Admin' });
const fresh = { billingAddress: address, shippingAddress: shipping, readOnly: { status: statusRow('PaymentSettled') } };
const cancelled = "Cancelled orders can't be edited";
const back = { id: orderId, state: 'PaymentSettled' };
const { readEdit, toModifying, modifyDryRunBilling, modifyBillingCityOnly, backToSettled } = fixture;

function setup(...entries: { status: number; body: unknown }[]) {
  const send = vi.fn<typeof fetch>();
  for (const { status, body } of entries) send.mockResolvedValueOnce(Response.json(body, { status }));
  const context: SyncContext = { connectorId: 'vendure', baseUrl, headers: { Authorization: 'Bearer admin' }, signal: new AbortController().signal, fetch: send };
  const requests = () => send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
  return { context, send, requests };
}

describe('Vendure order edit', () => {
  it('reads both addresses and shows the state only as read-only', async () => {
    const { context, send, requests } = setup(readEdit);
    expect(await edit.read(context, orderId)).toStrictEqual(fresh);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(`${baseUrl}/admin-api`, expect.objectContaining({ method: 'POST' }));
    expect(requests()[0].variables).toStrictEqual({ id: orderId });
  });

  it('adds a missing billing address as writable', async () => {
    const { context } = setup(fixture.readNoBilling);
    expect(await edit.read(context, '4')).toStrictEqual({
      ...fresh, billingAddress: {}, shippingAddress: { ...shipping, firstName: 'Ship nobilling' },
    });
  });

  it('shows both addresses as read-only on a cancelled order', async () => {
    const { context } = setup(fixture.readCanceled);
    expect(await edit.read(context, '3')).toStrictEqual({ readOnly: {
      status: statusRow('Cancelled'),
      billingAddress: { value: { ...address, firstName: 'Bill canceled' }, reason: cancelled },
      shippingAddress: { value: { ...shipping, firstName: 'Ship canceled' }, reason: cancelled },
    } });
  });

  it('returns null for a missing order', async () => {
    const { context } = setup(fixture.readMissing);
    expect(await edit.read(context, '9999')).toStrictEqual(null);
  });

  it('saves a billing city change and returns to PaymentSettled', async () => {
    const dryRun = structuredClone(modifyDryRunBilling);
    dryRun.body.data.modifyOrder.billingAddress = modifyBillingCityOnly.body.data.modifyOrder.billingAddress;
    dryRun.body.data.modifyOrder.totalWithTax = 316;
    const { context, requests } = setup(readEdit, toModifying, dryRun, modifyBillingCityOnly, backToSettled);
    expect(await edit.update(context, orderId, billing)).toStrictEqual({ status: 'saved', snapshot: {
      readOnly: fresh.readOnly, shippingAddress: { ...shipping, country: 'DK' },
      billingAddress: { firstName: 'Bill edit', address1: 'Hauptstr. 1', city: 'Hamburg', state: 'BE', postcode: '10115', country: 'DE', phone: '+49 30 000000' },
    } });
    const input = { orderId, options: { recalculateShipping: false, freezePromotions: true }, updateBillingAddress: {
      fullName: 'Bill edit', company: 'Tally Test', streetLine1: 'Hauptstr. 1', streetLine2: 'Hof 2',
      city: 'Hamburg', province: 'BE', postalCode: '10115', countryCode: 'DE', phoneNumber: '+49 30 000000',
    } };
    expect(requests().slice(1).map(request => request.variables)).toStrictEqual([
      { id: orderId, state: 'Modifying' }, { input: { ...input, dryRun: true } }, { input: { ...input, dryRun: false } }, back,
    ]);
  });

  it('refuses a change that alters the total and returns the order to its state', async () => {
    const dryRun = structuredClone(modifyDryRunBilling);
    dryRun.body.data.modifyOrder.totalWithTax = 330;
    const { context, requests } = setup(readEdit, toModifying, dryRun, backToSettled);
    expect(await edit.update(context, orderId, billing)).toStrictEqual({
      status: 'refused', code: 'order_state', message: 'This change alters the order total; edit it in Vendure Admin',
    });
    expect(requests().flatMap(({ variables }) => variables.input ? [variables.input.dryRun] : [])).toStrictEqual([true]);
    expect(requests().at(-1).variables).toStrictEqual(back);
  });

  it('returns to the prior state when modifyOrder refuses', async () => {
    const { context, requests } = setup(readEdit, toModifying, modifyDryRunBilling, fixture.modifyWhileSettled, backToSettled);
    expect(await edit.update(context, orderId, billing)).toStrictEqual({ status: 'refused', code: 'order_state' });
    expect(requests().at(-1).variables).toStrictEqual(back);
  });

  it('refuses an unknown country as invalid and returns to the prior state', async () => {
    const { context, requests } = setup(readEdit, toModifying, fixture.modifyBadCountry, backToSettled);
    expect(await edit.update(context, orderId, { ...billing, to: { ...address, country: 'XX' } })).toStrictEqual({
      status: 'refused', code: 'invalid', message: 'The countryCode "XX" was not recognized',
    });
    expect(requests().at(-1).variables).toStrictEqual(back);
  });

  it('rejects when the order cannot leave Modifying', async () => {
    const refused = { status: 200, body: { data: { transitionOrderToState: {
      errorCode: 'ORDER_STATE_TRANSITION_ERROR', message: 'Transition refused', transitionError: 'Cannot return to PaymentSettled',
    } } } };
    const { context } = setup(readEdit, toModifying, modifyDryRunBilling, modifyBillingCityOnly, refused);
    await expect(edit.update(context, orderId, billing)).rejects.toThrow('order left in Modifying: Cannot return to PaymentSettled');
  });

  it('refuses a cancelled order without writing', async () => {
    const { context, send } = setup(fixture.readCanceled);
    expect(await edit.update(context, '3', billing)).toStrictEqual({ status: 'refused', code: 'order_state', message: cancelled });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('returns conflict when the store moved since the edit opened', async () => {
    const { context, send } = setup(readEdit);
    expect(await edit.update(context, orderId, { ...billing, from: { ...address, city: 'Bonn' } })).toStrictEqual({ status: 'conflict', snapshot: fresh });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('maps a missing permission to refused forbidden and still transitions back', async () => {
    const forbidden = { status: 200, body: { errors: [{ message: 'You are not currently authorized to perform this action', extensions: { code: 'FORBIDDEN' } }], data: null } };
    const signedIn = { status: 200, body: { data: { activeAdministrator: { id: '1' } } } };
    const { context, requests } = setup(readEdit, toModifying, forbidden, signedIn, backToSettled);
    expect(await edit.update(context, orderId, billing)).toStrictEqual({ status: 'refused', code: 'forbidden' });
    expect(requests().at(-1)).toStrictEqual({ query: expect.stringContaining('transitionOrderToState'), variables: back });
  });

  it('refuses a status change as invalid without a request', async () => {
    const { context, send } = setup();
    expect(await edit.update(context, orderId, { field: 'status', from: 'PaymentSettled', to: 'Shipped' })).toStrictEqual({ status: 'refused', code: 'invalid' });
    expect(send).not.toHaveBeenCalled();
  });

  it('the connector exposes orderEdit', () => {
    expect(createVendureConnector().orderEdit).toBe(edit);
    expect(edit.fields).toStrictEqual(['billingAddress', 'shippingAddress', 'status']);
  });
});
