import { describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type OrderEditChange, type SyncContext } from '@tallyui/core';
import { createWooOrderEdit } from './order-edit';
import { woocommerceConnector } from './index';
import onHold from './__tests__/fixtures/order-edit-2.0.7/order-on-hold.json';
import onHoldCaptured from './__tests__/fixtures/order-edit-2.0.7/order-on-hold-captured.json';
import guest from './__tests__/fixtures/order-edit-2.0.7/order-guest.json';
import posOpen from './__tests__/fixtures/order-edit-2.0.7/order-pos-open.json';
import pushCustomerNote from './__tests__/fixtures/order-edit-2.0.7/push-customer-note.json';
import pushCustomer from './__tests__/fixtures/order-edit-2.0.7/push-customer.json';
import pushCustomerGuest from './__tests__/fixtures/order-edit-2.0.7/push-customer-guest.json';
import pushBilling from './__tests__/fixtures/order-edit-2.0.7/push-billing.json';
import pushShipping from './__tests__/fixtures/order-edit-2.0.7/push-shipping.json';
import pushStatusPending from './__tests__/fixtures/order-edit-2.0.7/push-status-pending.json';
import pushStatusCancelled from './__tests__/fixtures/order-edit-2.0.7/push-status-cancelled.json';
import answerSaved from './__tests__/fixtures/order-edit-2.0.7/answer-saved.json';
import answerConflict from './__tests__/fixtures/order-edit-2.0.7/answer-conflict.json';

type Row = Record<string, unknown>;
const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const rev = (c: string) => `sha256:${c.repeat(64)}`;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Reply = () => Response | Error | Promise<Response | Error>;
interface Store {
  order?: Row | null; version?: unknown; site?: Reply; orders?: Reply;
  pushes?: Array<Response | Error | { response: Response; orders: Reply }>;
}

/** A fake WCPOS 2.0.7 store: /site, the orders proxy and push/orders, recording every request. */
function shop({ order = onHold, version = '2.0.7', site, orders, pushes = [] }: Store = {}) {
  const calls: Array<{ url: string; method: string; body: Row | undefined }> = [];
  let n = 0;
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const href = String(url);
    calls.push({ url: href, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = await (href === `${baseUrl}/site` ? (site ? site() : json(200, { wcpos_version: version }))
      : href.startsWith(`${baseUrl}/orders?`) ? (orders ? orders() : json(200, order ? [order] : []))
        : href === `${baseUrl}/push/orders` ? pushes.shift() ?? new Error('no reply queued')
          : new Error(`unexpected ${href}`));
    if (reply instanceof Error) throw reply;
    if ('orders' in reply) {
      orders = reply.orders;
      return reply.response;
    }
    return reply;
  });
  const context: SyncContext = { connectorId: 'woocommerce', baseUrl, headers: { Authorization: 'Bearer t' }, fetch };
  const edit = createWooOrderEdit({ newId: () => `00000000-0000-4000-8000-00000000000${++n}` });
  return {
    calls,
    posts: () => calls.filter((call) => call.method === 'POST').map((call) => call.body as Row),
    read: (id = '1234') => edit.read(context, id),
    update: (change: OrderEditChange, id = '1234') => edit.update(context, id, change),
  };
}

const PENDING = { value: 'pending', label: 'Pending payment' };
const ON_HOLD = { value: 'on-hold', label: 'On hold' };
const CANCELLED = { value: 'cancelled', label: 'Cancelled' };
const BILLING = {
  firstName: 'Live', lastName: 'Test', address1: '1 Test Street', city: 'Testville', state: 'NSW', postcode: '2000', country: 'AU',
  email: 'live.test@example.com', phone: '0400000000',
};
const SHIPPING = { firstName: 'Live', lastName: 'Test', address1: '1 Test Street', city: 'Testville', state: 'NSW', postcode: '2000', country: 'AU' };
const LIVE = { id: '7', label: 'Live Test' };

/** The on-hold order with these entries after its uuid and _pos_user meta. */
const withMeta = (meta: unknown[], over: Row = {}): Row => ({ ...onHold, meta_data: [...onHold.meta_data.slice(0, 2), ...meta], ...over });
const ledger = (payments: unknown, schema: unknown = 1) => ({ id: 503, key: '_wcpos_payments', value: { schema, payments } });
const payment = (status: unknown) => ({ id: '91078e8d-57c2-4d7f-91d9-84f2dd94c920', method_id: 'pos_cash', amount: '10.00', currency: 'AUD', status });
const conflict = (current: Row, currentRevision = rev('6')) => ({
  response: json(409, { ...answerConflict, current: { ...current, tax_ids: undefined }, currentRevision }),
  orders: () => json(200, [{ ...current, _rxdb_revision: currentRevision }]),
});
const saved = () => json(200, answerSaved);
const note = (to: string, from = 'Leave at the door'): OrderEditChange => ({ field: 'customerNote', from, to });
const status = (to: string, from = 'on-hold'): OrderEditChange => ({ field: 'status', from, to });

describe('wooOrderEdit rows (ADR-100 Woo)', () => {
  it('r1 customerNote: pushes {customer_note} with the read revision and the order\'s uuid as recordId', async () => {
    const store = shop({ pushes: [saved()] });
    const result = await store.update(note('Ring the bell'));
    expect(store.posts()).toEqual([pushCustomerNote]);
    expect(store.calls.find((call) => call.method === 'POST')?.url).toBe(`${baseUrl}/push/orders`);
    expect(result).toEqual({ status: 'saved', snapshot: expect.objectContaining({ customerNote: 'Ring the bell', revision: rev('2') }) });
  });

  it('r2 customer: a registered customer pushes customer_id with billing and shipping in one write', async () => {
    const store = shop({ pushes: [saved()] });
    const result = await store.update({
      field: 'customer', from: LIVE, to: { id: '8', label: 'Test Live' },
      billingAddress: { from: BILLING, to: { firstName: 'Test', lastName: 'Live', address1: '2 Live Road', city: 'Testville', state: 'NSW', postcode: '2000', country: 'AU', email: 'test.live@example.com' } },
      shippingAddress: { from: SHIPPING, to: { firstName: 'Test', lastName: 'Live', address1: '2 Live Road', city: 'Testville', state: 'NSW', postcode: '2000', country: 'AU' } },
    });
    expect(store.posts()).toEqual([pushCustomer]);
    expect(result.status).toBe('saved');
  });

  it('r3 customer: the guest case pushes customer_id 0', async () => {
    expect((await shop({ order: guest }).read('1235'))?.customer).toEqual({ id: null, label: 'Guest' });
    const store = shop({ pushes: [saved()] });
    await store.update({ field: 'customer', from: LIVE, to: { id: null, label: 'Guest' } });
    expect(store.posts()).toEqual([pushCustomerGuest]);
  });

  it('r4 billingAddress: pushes the whole billing address with email, \'\' for absent keys', async () => {
    const store = shop({ pushes: [saved()] });
    await store.update({ field: 'billingAddress', from: BILLING,
      to: { firstName: 'Live', lastName: 'Test', address1: '3 Test Lane', city: 'Testville', postcode: '2000', country: 'AU', email: 'live.test@example.com' } });
    expect(store.posts()).toEqual([pushBilling]);
  });

  it('r5 shippingAddress: pushes the whole shipping address without email', async () => {
    const store = shop({ pushes: [saved()] });
    await store.update({ field: 'shippingAddress', from: SHIPPING,
      to: { firstName: 'Live', lastName: 'Test', address1: '3 Test Lane', city: 'Testville', state: 'NSW', postcode: '2000', country: 'AU' } });
    expect(store.posts()).toEqual([pushShipping]);
  });

  it('r6 status: on-hold to pending pushes {status:\'pending\'}', async () => {
    const store = shop({ pushes: [saved()] });
    expect((await store.update(status('pending'))).status).toBe('saved');
    expect(store.posts()).toEqual([pushStatusPending]);
  });

  it('s3 status: Cancelled is offered and pushed when the ledger shows no money', async () => {
    const store = shop({ pushes: [saved()] });
    const snapshot = await store.read();
    expect(snapshot?.status?.options).toEqual([PENDING, ON_HOLD, CANCELLED]);
    expect(snapshot?.status?.unavailable).toBeUndefined();
    expect((await store.update(status('cancelled'))).status).toBe('saved');
    expect(store.posts()).toEqual([pushStatusCancelled]);
    // No ledger meta at all, and no paid date: offered too.
    for (const datePaid of [null, '']) {
      const read = await shop({ order: withMeta([], { date_paid: datePaid }) }).read();
      expect(read?.status?.options).toEqual([PENDING, ON_HOLD, CANCELLED]);
      expect(read?.status?.unavailable).toBeUndefined();
    }
  });
});

describe('wooOrderEdit customer tax IDs', () => {
  const from = [{ type: 'gb_vat', value: 'GB789' }];
  const to = [{ type: 'eu_vat', value: 'DE123', country: 'DE', label: 'VAT' }, { type: 'us_ein', value: '456', country: 'US' }];
  const order = { ...onHold, tax_ids: from };
  const address = { firstName: 'Test', lastName: 'Live', address1: '2 Live Road', city: 'Testville', state: 'NSW', postcode: '2000', country: 'AU' };
  const customer: OrderEditChange = {
    field: 'customer', from: LIVE, to: { id: '8', label: 'Test Live' },
    billingAddress: { from: BILLING, to: { ...address, email: 'test.live@example.com' } },
    shippingAddress: { from: SHIPPING, to: address },
  };
  const change = { ...customer, taxIds: { from, to } };

  it('W1 pushes the customer, addresses and two IDs with country and label together', async () => {
    const document = { ...onHold, ...pushCustomer.payload, tax_ids: to };
    const store = shop({ order, pushes: [json(200, { ...answerSaved, document })] });
    expect(await store.update(change)).toMatchObject({ status: 'saved', snapshot: { taxIds: to } });
    expect(store.posts().map((post) => post.payload)).toEqual([{ ...pushCustomer.payload, tax_ids: to }]);
  });

  it('W2 sends an unknown type as other with the type as its label', async () => {
    const store = shop({ order, pushes: [saved()] });
    await store.update({ ...change, taxIds: { from, to: [{ type: 'local', value: '12', label: 'Custom', country: 'GB' }] } });
    expect(store.posts()[0]!.payload).toEqual({ ...pushCustomer.payload, tax_ids: [{ type: 'other', label: 'local', value: '12', country: 'GB' }] });
  });

  it('W3 omits tax_ids when the change carries none', async () => {
    const store = shop({ order, pushes: [saved()] });
    await store.update(customer);
    const payload = store.posts()[0]!.payload as Row;
    expect(payload).toEqual(pushCustomer.payload);
    expect('tax_ids' in payload).toBe(false);
  });

  it('W4 distinguishes missing, empty and blocked tax IDs', async () => {
    expect(await shop().read()).not.toHaveProperty('taxIds');
    expect(await shop({ order: { ...onHold, tax_ids: null } }).read()).not.toHaveProperty('taxIds');
    expect((await shop({ order: { ...onHold, tax_ids: [] } }).read())?.taxIds).toEqual([]);
    expect(await shop({ order, version: '2.0.3' }).read()).not.toHaveProperty('taxIds');
    expect((await shop({ order: { ...order, tax_ids: [...from, { type: 'other' }] } }).read())?.taxIds).toEqual(from);
  });

  it('W5 resends once on a 409 only if the stored IDs still match', async () => {
    const moved = [{ type: 'eu_vat', value: 'FR123' }];
    const changed = shop({ order, pushes: [conflict({ ...order, tax_ids: moved }), saved()] });
    expect(await changed.update(change)).toMatchObject({ status: 'conflict', snapshot: { taxIds: moved } });
    expect(changed.posts()).toHaveLength(1);
    const document = { ...onHold, ...pushCustomer.payload, tax_ids: to };
    const same = shop({ order, pushes: [conflict(order), json(200, { ...answerSaved, document })] });
    expect((await same.update(change)).status).toBe('saved');
    expect(same.posts().map((post) => post.baseRevision)).toEqual([rev('1'), rev('6')]);
    expect(same.posts().map((post) => post.payload)).toEqual([{ ...pushCustomer.payload, tax_ids: to }, { ...pushCustomer.payload, tax_ids: to }]);
    expect(same.posts()[1]!.mutationId).not.toBe(same.posts()[0]!.mutationId);
  });

  it('W6 returns the invalid tax IDs refusal with the store message', async () => {
    const message = 'Invalid VAT number';
    const store = shop({ order, pushes: [json(400, { code: 'woocommerce_pos_rest_invalid_tax_ids', message })] });
    expect(await store.update(change)).toEqual({ status: 'refused', code: 'invalid', message });
    expect(store.posts()).toHaveLength(1);
  });

  it('W7 a note conflict keeps the tax IDs from the re-read', async () => {
    const store = shop({ order, pushes: [conflict({ ...order, customer_note: 'Moved note', tax_ids: to })] });
    expect(await store.update(note('Ring the bell'))).toMatchObject({ status: 'conflict', snapshot: { taxIds: to } });
    expect(store.posts()).toHaveLength(1);
  });

  it('W8 two conflicts return the third read with its tax IDs and revision', async () => {
    const latest = { ...order, tax_ids: to, _rxdb_revision: rev('8') };
    const store = shop({ order, pushes: [conflict(order), { ...conflict(order, rev('7')), orders: () => json(200, [latest]) }] });
    expect(await store.update(change)).toMatchObject({ status: 'conflict', snapshot: { taxIds: to, revision: rev('8') } });
    expect(store.posts()).toHaveLength(2);
  });

  it.each([1, 2])('W9 a missing order after POST %i gives not_found', async (count) => {
    const gone = { ...conflict(order), orders: () => json(200, []) };
    const store = shop({ order, pushes: count === 1 ? [gone] : [conflict(order), gone] });
    expect(await store.update(change)).toEqual({ status: 'refused', code: 'not_found' });
    expect(store.posts()).toHaveLength(count);
  });

  it('W10 a failed re-read throws its own error without a resend', async () => {
    for (const [reply, error] of [[json(500, {}), 'order edit read failed (HTTP 500)'],
      [new Error('offline'), 'order edit read failed (HTTP 0)'], [json(401, {}), ConnectorUnauthorizedError]] as const) {
      const store = shop({ order, pushes: [{ ...conflict(order), orders: () => reply }] });
      await expect(store.update(change)).rejects.toThrow(error);
      expect(store.posts()).toHaveLength(1);
    }
  });

  it('W11 the resend uses the newer revision from the re-read', async () => {
    const newer = { ...order, _rxdb_revision: rev('7') };
    const store = shop({ order, pushes: [{ ...conflict(order), orders: () => json(200, [newer]) }, saved()] });
    expect((await store.update(change)).status).toBe('saved');
    expect(store.posts().map((post) => post.baseRevision)).toEqual([rev('1'), rev('7')]);
  });

  it('W12 a capture visible only on the re-read blocks cancellation', async () => {
    const store = shop({ pushes: [{ ...conflict(onHold), orders: () => json(200, [onHoldCaptured]) }] });
    expect(await store.update(status('cancelled'))).toEqual({ status: 'refused', code: 'order_state' });
    expect(store.posts()).toHaveLength(1);
  });

  it('W13 pushes empty tax_ids with the new customer or guest', async () => {
    const taxIds = { from, to: [] };
    const store = shop({ order, pushes: [saved()] });
    await store.update({ ...customer, taxIds });
    expect(store.posts().map((post) => post.payload)).toEqual([{ ...pushCustomer.payload, tax_ids: [] }]);
    const guest = shop({ order, pushes: [saved()] });
    await guest.update({ field: 'customer', from: LIVE, to: { id: null, label: 'Guest' }, taxIds });
    expect(guest.posts().map((post) => post.payload)).toEqual([{ customer_id: 0, tax_ids: [] }]);
  });

  it('W14 resends empty tax_ids after a 409 with the order unchanged', async () => {
    const store = shop({ order, pushes: [conflict(order), saved()] });
    expect((await store.update({ ...customer, taxIds: { from, to: [] } })).status).toBe('saved');
    const payload = { ...pushCustomer.payload, tax_ids: [] };
    expect(store.posts().map((post) => post.payload)).toEqual([payload, payload]);
  });

  describe('VAT numbers in keys owned by WCPOS (#3407)', () => {
    const listed = [{ type: 'eu_vat', value: 'DE111111111', country: 'DE' }];
    const hidden = { type: 'other', value: 'DE888888888' };
    const both = [...listed, hidden];
    const key = '_billing_vat_number';
    const aelia = '_eu_vat_data';
    const owned = { key: '_wcpos_tax_ids_owned_keys', value: [key] };
    const vat = { key, value: hidden.value };
    const listedOrder = withMeta([{ key, value: 'DE111111111' }, owned], { tax_ids: listed });
    const hiddenOrder = withMeta([vat, owned], { tax_ids: listed });
    const replace = { ...customer, taxIds: { from: listed, to } };

    it('V1 reads the hidden VAT number after the listed one', async () => {
      expect((await shop({ order: hiddenOrder }).read())?.taxIds).toEqual(both);
    });

    it('V2 counts the listed number once regardless of case, spaces or country prefix', async () => {
      for (const value of ['DE111111111', 'de 111 111 111', '111111111']) {
        const order = withMeta([{ key, value }, owned], { tax_ids: listed });
        expect((await shop({ order }).read())?.taxIds).toEqual(listed);
      }
    });

    it('V3 adds an unlisted Aelia vat_number as stored without the country prefix', async () => {
      for (const vat_number of ['888888888', '111111111']) {
        const entry = { key: aelia, value: { vat_number, country: 'DE' } };
        const order = withMeta([entry, { ...owned, value: [aelia] }], { tax_ids: listed });
        const expected = vat_number === '888888888' ? [...listed, { type: 'other', value: '888888888' }] : listed;
        expect((await shop({ order }).read())?.taxIds).toEqual(expected);
      }
    });

    it('V4 ignores a key outside the owned list or with no owned list', async () => {
      for (const meta of [[vat, { ...owned, value: [aelia] }], [vat]]) {
        const order = withMeta(meta, { tax_ids: listed });
        expect((await shop({ order }).read())?.taxIds).toEqual(listed);
      }
    });

    it('V5 ignores absent, blank, null or incomplete VAT data', async () => {
      for (const meta of [[], ...['', '   ', null, { country: 'DE' }].map((value) => [{ key, value }])]) {
        const order = withMeta([...meta, owned], { tax_ids: listed });
        expect((await shop({ order }).read())?.taxIds).toEqual(listed);
      }
    });

    it('V6 reads every row of each owned key and adds each new number once in meta order', async () => {
      const repeated = withMeta([{ key, value: 'DE111111111' }, vat, owned], { tax_ids: listed });
      expect((await shop({ order: repeated }).read())?.taxIds).toEqual(both);
      const keys = { ...owned, value: [aelia, key] };
      const duplicate = withMeta([vat, { key: aelia, value: { vat_number: hidden.value } }, keys], { tax_ids: listed });
      expect((await shop({ order: duplicate }).read())?.taxIds).toEqual(both);
      const distinct = withMeta([{ key, value: ' DE888888888 ' }, { key: aelia, value: { vat_number: 999999999 } }, keys], { tax_ids: listed });
      expect((await shop({ order: distinct }).read())?.taxIds).toEqual([...both, { type: 'other', value: '999999999' }]);
    });

    it('V7 adds to an empty tax_ids array but leaves missing or non-array tax_ids absent', async () => {
      const order = withMeta([vat, owned]);
      expect((await shop({ order: { ...order, tax_ids: [] } }).read())?.taxIds).toEqual([hidden]);
      expect(await shop({ order }).read()).not.toHaveProperty('taxIds');
      expect(await shop({ order: { ...order, tax_ids: null } }).read()).not.toHaveProperty('taxIds');
    });

    it('V8 checks the owned number against both listed IDs', async () => {
      for (const { value } of to) {
        const order = withMeta([{ key, value }, owned], { tax_ids: to });
        expect((await shop({ order }).read())?.taxIds).toEqual(to);
      }
    });

    it('V9 ignores null meta entries and malformed owned lists', async () => {
      for (const value of [key, { key }]) {
        const order = withMeta([null, vat, { ...owned, value }], { tax_ids: listed });
        expect((await shop({ order }).read())?.taxIds).toEqual(listed);
      }
    });

    it('V10 conflicts before posting a replacement that missed the hidden number', async () => {
      const store = shop({ order: hiddenOrder, pushes: [saved()] });
      expect(await store.update(replace)).toMatchObject({ status: 'conflict', snapshot: { taxIds: both } });
      expect(store.posts()).toHaveLength(0);
    });

    it('V11 conflicts before posting a clear that missed the hidden number', async () => {
      const store = shop({ order: hiddenOrder, pushes: [saved()] });
      expect(await store.update({ ...customer, taxIds: { from: listed, to: [] } })).toMatchObject({ status: 'conflict', snapshot: { taxIds: both } });
      expect(store.posts()).toHaveLength(0);
    });

    it('V12 posts the chosen IDs once when the cashier saw both numbers', async () => {
      const store = shop({ order: hiddenOrder, pushes: [saved()] });
      expect((await store.update({ ...customer, taxIds: { from: both, to } })).status).toBe('saved');
      expect(store.posts().map((post) => post.payload)).toEqual([{ ...pushCustomer.payload, tax_ids: to }]);
    });

    it('V13 stops after one post when the 409 re-read reveals a changed VAT number', async () => {
      const store = shop({ order: listedOrder, pushes: [conflict(hiddenOrder), saved()] });
      expect(await store.update(replace)).toMatchObject({ status: 'conflict', snapshot: { taxIds: both } });
      expect(store.posts()).toHaveLength(1);
    });

    it('V14 posts customer and note changes without tax_ids when neither edits them', async () => {
      const store = shop({ order: hiddenOrder, pushes: [saved(), saved()] });
      expect((await store.update(customer)).status).toBe('saved');
      expect((await store.update(note('Ring the bell'))).status).toBe('saved');
      expect(store.posts().map((post) => post.payload)).toEqual([pushCustomer.payload, { customer_note: 'Ring the bell' }]);
    });

    it('V15 includes the hidden number from the saved document', async () => {
      const store = shop({ order: listedOrder, pushes: [json(200, { ...answerSaved, document: hiddenOrder })] });
      expect(await store.update(note('Ring the bell'))).toMatchObject({ status: 'saved', snapshot: { taxIds: both } });
    });

    it('V16 reads any owned key, also one after the owned list, and tells two countries with the same digits apart', async () => {
      const order = withMeta([{ ...owned, value: ['_shop_own_key'] }, { key: '_shop_own_key', value: 'FR111111111' }], { tax_ids: listed });
      expect((await shop({ order }).read())?.taxIds).toEqual([...listed, { type: 'other', value: 'FR111111111' }]);
    });

    it('V17 shows an unchanged number of the till once and saves the next customer change without a conflict', async () => {
      const british = [{ type: 'gb_vat', value: 'GB123456789', country: 'GB' }];
      for (const [ids, stored] of [[listed, 'DE111111111'], [british, 'GB123456789'], [british, '123456789']] as const) {
        const order = withMeta([{ key, value: stored }, owned], { tax_ids: ids });
        const store = shop({ order, pushes: [saved()] });
        const from = (await store.read())?.taxIds;
        expect(from).toEqual(ids);
        expect((await store.update({ ...customer, taxIds: { from: from!, to } })).status).toBe('saved');
        expect(store.posts().map((post) => post.payload)).toEqual([{ ...pushCustomer.payload, tax_ids: to }]);
      }
    });
  });
});

describe('wooOrderEdit read and snapshot', () => {
  it('R-nonjson: a 200 orders read with HTML rejects with the HTTP status', async () => {
    await expect(shop({ orders: () => new Response('<html>', { status: 200 }) }).read()).rejects.toThrow('HTTP 200');
  });

  it('R-uuid: a malformed POS id puts every field in readOnly', async () => {
    const meta_data = onHold.meta_data.map((meta) => meta.key === '_woocommerce_pos_uuid' ? { ...meta, value: 'abc' } : meta);
    const snapshot = await shop({ order: { ...onHold, meta_data } }).read();
    for (const field of ['customerNote', 'customer', 'billingAddress', 'shippingAddress', 'status'] as const) {
      expect(snapshot?.readOnly?.[field]?.reason).toBe('The store sent no POS id for this order');
      expect(snapshot?.[field]).toBeUndefined();
    }
  });

  it('s1 read maps note, customer, both addresses, status and revision from the 2.0.7 order fixture', async () => {
    const store = shop();
    expect(await store.read()).toStrictEqual({
      customerNote: 'Leave at the door',
      customer: LIVE,
      billingAddress: BILLING,
      shippingAddress: SHIPPING,
      status: { value: 'on-hold', label: 'On hold', options: [PENDING, ON_HOLD, CANCELLED] },
      revision: rev('1'),
    });
    expect(store.calls.map(({ url, method }) => [method, url]).sort()).toEqual([
      ['GET', `${baseUrl}/orders?include=1234&per_page=1`], ['GET', `${baseUrl}/site`],
    ]);
  });

  it('s2 read: an unknown order id, or an empty list, is null; a non-numeric id makes no request', async () => {
    expect(await shop({ order: null }).read()).toBeNull();
    expect(await shop({ order: { ...onHold, id: 999 } }).read()).toBeNull();
    expect(await shop({ orders: () => json(200, { not: 'a list' }) }).read()).toBeNull();
    for (const id of ['abc', '0', '12a', '', '-1']) {
      const store = shop();
      expect(await store.read(id)).toBeNull();
      expect(store.calls).toEqual([]);
    }
  });

  it('s4 status: pos-open is read-only \'Open on a till\' and offers nothing', async () => {
    const snapshot = await shop({ order: posOpen }).read('1236');
    expect(snapshot?.status).toBeUndefined();
    expect(snapshot?.readOnly).toStrictEqual({ status: { value: { value: 'pos-open', label: 'pos-open', options: [] }, reason: 'Open on a till' } });
    expect(snapshot?.customerNote).toBe('Leave at the door');
  });

  it('s5 status: processing, completed, refunded, failed and cancelled are read-only; the other four fields stay writable', async () => {
    for (const [value, label] of [['processing', 'processing'], ['completed', 'completed'], ['refunded', 'refunded'], ['failed', 'failed'],
      ['cancelled', 'Cancelled'], ['wc-processing', 'processing']]) {
      const store = shop({ order: { ...onHold, status: value } });
      const snapshot = await store.read();
      const stripped = value.replace(/^wc-/, '');
      expect(snapshot?.status).toBeUndefined();
      expect(snapshot?.readOnly).toStrictEqual({ status: { value: { value: stripped, label, options: [] }, reason: `Not editable from ${label}` } });
      expect(snapshot).toMatchObject({ customerNote: 'Leave at the door', customer: LIVE, billingAddress: BILLING, shippingAddress: SHIPPING });
      expect(await store.update(status('pending', stripped))).toEqual({ status: 'conflict', snapshot });
      expect(store.posts()).toEqual([]);
    }
  });

  it('s6 read: no _rxdb_revision or no _woocommerce_pos_uuid puts all five fields in readOnly with the reason', async () => {
    const { _rxdb_revision: _dropped, ...noRevision } = onHold;
    const noUuid = { ...onHold, meta_data: onHold.meta_data.slice(1) };
    for (const [order, reason] of [[noRevision, 'The store sent no revision for this order'], [{ ...onHold, _rxdb_revision: '' }, 'The store sent no revision for this order'],
      [noUuid, 'The store sent no POS id for this order']] as const) {
      const store = shop({ order });
      const snapshot = await store.read();
      expect(Object.keys(snapshot?.readOnly ?? {}).sort()).toEqual(['billingAddress', 'customer', 'customerNote', 'shippingAddress', 'status']);
      expect(Object.values(snapshot?.readOnly ?? {}).every((entry) => entry.reason === reason)).toBe(true);
      expect(snapshot?.readOnly?.customerNote?.value).toBe('Leave at the door');
      expect(snapshot?.customerNote).toBeUndefined();
      expect(snapshot?.status).toBeUndefined();
      expect((await store.update(note('Ring the bell'))).status).toBe('conflict');
      expect(store.posts()).toEqual([]);
    }
  });

  it('v1 / R4 read: a store below 2.0.4 (2.0.3, 2.0.4-beta.1, 1.10.20) or one that names no version puts all five fields in readOnly', async () => {
    const below: Store[] = [{ version: '2.0.3' }, { version: '2.0.4-beta.1' }, { version: '1.10.20' }, { version: null }];
    for (const store of below) {
      const snapshot = await shop(store).read();
      expect(Object.keys(snapshot?.readOnly ?? {})).toHaveLength(5);
      expect(Object.values(snapshot?.readOnly ?? {}).every((entry) => entry.reason === 'Needs WooCommerce POS 2.0.4 or later')).toBe(true);
      expect(snapshot?.customerNote).toBeUndefined();
    }
    for (const version of ['2.0.4', '2.0.5', '2.1.0']) {
      const snapshot = await shop({ version }).read();
      expect(snapshot?.readOnly).toBeUndefined();
      expect(snapshot?.customerNote).toBe('Leave at the door');
    }
  });
});

describe('wooOrderEdit when /site does not answer the read (#3359)', () => {
  const failure = (what: string) => `connector-woocommerce: order edit read failed (${what})`;
  const offline = () => new Error('offline');
  const http = (code: number) => () => json(code, {});
  const page = () => new Response('<html>', { status: 200 });

  /** Reads with both requests under way; the answer named `last` is held until the other one has landed. */
  async function readWith(site: Reply, orders: Reply, last: 'site' | 'orders') {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const late = (reply: Reply): Reply => async () => { await held; return reply(); };
    const store = shop({ site: last === 'site' ? late(site) : site, orders: last === 'orders' ? late(orders) : orders });
    const result = store.read().then(() => { throw new Error('the read did not fail'); }, (error: unknown) => error as Error);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.calls).toHaveLength(2);
    release();
    return result;
  }

  const failures: Array<[string, Reply, string]> = [
    ['R1 no answer', offline, 'HTTP 0'], ['R2 HTTP 500', http(500), 'HTTP 500'], ['R2 HTTP 404', http(404), 'HTTP 404'],
    ['R3 a page that is not JSON', page, 'HTTP 200'],
  ];

  it.each(failures)('%s: the read throws and never calls the store too old', async (_name, site, what) => {
    await expect(shop({ site }).read()).rejects.toThrow(new Error(failure(what)));
  });

  it.each(failures)('R8 %s: update throws before any push', async (_name, site, what) => {
    const store = shop({ site, pushes: [saved()] });
    await expect(store.update(note('Ring the bell'))).rejects.toThrow(new Error(failure(what)));
    expect(store.posts()).toEqual([]);
  });

  it.each([401, 403])('R5 /site %i throws ConnectorUnauthorizedError', async (code) => {
    await expect(shop({ site: http(code) }).read()).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
  });

  describe.each(['site', 'orders'] as const)('with the %s answer last', (last) => {
    it.each(failures)('R6 %s, orders 401: the refused sign-in wins', async (_name, site) => {
      const error = await readWith(site, http(401), last);
      expect(error).toBeInstanceOf(ConnectorUnauthorizedError);
      expect(error.message).toBe('WooCommerce orders: HTTP 401');
    });

    it.each<[number, string, Reply]>([[401, '500', http(500)], [401, 'no answer', offline], [403, '500', http(500)], [403, 'no answer', offline]])(
      'R7 /site %i, orders %s: the refused sign-in wins', async (code, _name, orders) => {
        const error = await readWith(http(code), orders, last);
        expect(error).toBeInstanceOf(ConnectorUnauthorizedError);
        expect(error.message).toBe(`WooCommerce site: HTTP ${code}`);
      });

    it('both fail and neither is a refused sign-in: the orders error is thrown', async () => {
      expect((await readWith(http(404), http(500), last)).message).toBe(failure('HTTP 500'));
    });
  });
});

describe('wooOrderEdit Pending payment on a completed POS sale', () => {
  const completedAt = { key: '_wcpos_completed_at', value: '' };
  const completions = { key: '_wcpos_completions', value: [] };
  const reopen = { ...PENDING, reason: 'Reopen the sale on the till' };
  const failed = ledger([payment('failed')]);
  it.each([
    ['S2-a', withMeta([completedAt, failed]), ON_HOLD, [ON_HOLD, CANCELLED], [reopen]],
    ['S2-b', withMeta([completions, ledger([payment('captured')])]), ON_HOLD, [ON_HOLD], [reopen, { ...CANCELLED, reason: 'Refund the payment first' }]],
    ['S2-c', withMeta([completedAt, failed], { status: 'pending' }), PENDING, [ON_HOLD, CANCELLED], [reopen]],
    ['S2-d', withMeta([failed]), ON_HOLD, [PENDING, ON_HOLD, CANCELLED], undefined],
  ] as const)('%s: preserves the current status and offers only allowed targets', async (_id, order, current, options, unavailable) => {
    const snapshot = await shop({ order }).read();
    expect(snapshot?.status?.value).toBe(current.value);
    expect(snapshot?.status?.options).toEqual(options);
    expect(snapshot?.status?.unavailable).toStrictEqual(unavailable);
  });
});

describe('wooOrderEdit On hold from Pending with POS money (#1714)', () => {
  const pending = { status: 'pending' };
  const captured = ledger([payment('captured')]);
  const pendingCaptured = withMeta([captured], pending);
  const finish = { ...ON_HOLD, reason: 'Finish the sale on the till' };
  const refund = { ...CANCELLED, reason: 'Refund the payment first' };
  const inMotion = 'Payment in progress. Finish or cancel it first.';
  const unreadable = "Can't check payments";
  const key = '_wcpos_gateway_attempts';
  const awaitingAttempt = { key, value: '{"schema":1,"attempts":{"att-1":{"fate":"sent","awaiting":{"destination":"email","at_gmt":"2026-12-03T00:00:00"}}}}' };
  const idleAttempt = { key, value: '{"schema":1,"attempts":{"att-1":{"fate":"sent","awaiting":null}}}' };
  const pendingAwaiting = withMeta([awaitingAttempt], pending);
  it.each([
    ['H1 captured', pendingCaptured, [PENDING], [finish, refund]],
    ['H2 authorized', withMeta([ledger([payment('authorized')])], pending), [PENDING],
      [{ ...ON_HOLD, reason: inMotion }, { ...CANCELLED, reason: inMotion }]],
    ['H3 unreadable', withMeta([ledger([payment('captured'), {}])], pending), [PENDING],
      [{ ...ON_HOLD, reason: unreadable }, { ...CANCELLED, reason: unreadable }]],
    ['H4 failed and voided', withMeta([ledger([payment('failed'), payment('voided')])], pending), [PENDING, ON_HOLD, CANCELLED], undefined],
    ['H5 paid date only', withMeta([], { ...pending, date_paid: '2026-12-01T10:00:00' }), [PENDING, ON_HOLD], [refund]],
    ['H6 already on hold', withMeta([captured]), [PENDING, ON_HOLD], [refund]],
    ['A1 awaiting attempt', pendingAwaiting, [PENDING, CANCELLED], [{ ...ON_HOLD, reason: inMotion }]],
    ['A2 idle attempt', withMeta([idleAttempt], pending), [PENDING, ON_HOLD, CANCELLED], undefined],
    ['A3 malformed attempts JSON', withMeta([{ key, value: '{not json' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A4 duplicate attempts meta', withMeta([idleAttempt, idleAttempt], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A5 already on hold with awaiting attempt', withMeta([awaitingAttempt]), [PENDING, ON_HOLD, CANCELLED], undefined],
    ['A6 legacy fate map', withMeta([{ key, value: '{"att-1":"paid"}' }], pending), [PENDING, ON_HOLD, CANCELLED], undefined],
    ['A8 empty attempts meta', withMeta([{ key, value: '' }], pending), [PENDING, ON_HOLD, CANCELLED], undefined],
    ['A9 attempts JSON null', withMeta([{ key, value: 'null' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A10 attempts JSON number', withMeta([{ key, value: '5' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A11 attempts JSON list', withMeta([{ key, value: '[]' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A12 attempts key null', withMeta([{ key, value: '{"schema":1,"attempts":null}' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A13 attempts key list', withMeta([{ key, value: '{"schema":1,"attempts":[]}' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A14 attempt entry is a string', withMeta([{ key, value: '{"schema":1,"attempts":{"att-1":"sent"}}' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A15 attempt entry without fate', withMeta([{ key, value: '{"schema":1,"attempts":{"att-1":{"awaiting":null}}}' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A16 attempt entry with a numeric fate', withMeta([{ key, value: '{"schema":1,"attempts":{"att-1":{"fate":1,"awaiting":null}}}' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A17 readable entry with no awaiting key is idle', withMeta([{ key, value: '{"schema":1,"attempts":{"att-1":{"fate":"sent"}}}' }], pending), [PENDING, ON_HOLD, CANCELLED], undefined],
    ['A18 awaiting entry beside an unreadable one', withMeta([{ key, value: '{"schema":1,"attempts":{"att-1":{"fate":"sent","awaiting":{"destination":"email","at_gmt":"2026-12-03T00:00:00"}},"att-2":"sent"}}' }], pending), [PENDING, CANCELLED], [{ ...ON_HOLD, reason: unreadable }]],
    ['A19 empty attempts map', withMeta([{ key, value: '{"schema":1,"attempts":{}}' }], pending), [PENDING, ON_HOLD, CANCELLED], undefined],
    ['N1a refunded ledger row', withMeta([ledger([{ status: 'refunded' }])], pending), [PENDING], [finish, refund]],
    ['N1b pending ledger row', withMeta([ledger([{ status: 'pending' }])], pending), [PENDING],
      [{ ...ON_HOLD, reason: inMotion }, { ...CANCELLED, reason: inMotion }]],
    ['N1c duplicate ledger meta', withMeta([ledger([]), ledger([])], pending), [PENDING],
      [{ ...ON_HOLD, reason: unreadable }, { ...CANCELLED, reason: unreadable }]],
    ['N1d no payment or completion evidence', withMeta([], pending), [PENDING, ON_HOLD, CANCELLED], undefined],
  ] as const)('%s', async (_name, order, options, unavailable) => {
    const snapshot = await shop({ order }).read();
    expect(snapshot?.status?.options).toEqual(options);
    expect(snapshot?.status?.unavailable).toStrictEqual(unavailable);
  });

  it.each([
    ['E1 (H7) completed sale with capture', captured, finish.reason],
    ['E2 completed sale with authorization', ledger([payment('authorized')]), inMotion],
    ['E3 completed sale with statusless payment', ledger([{}]), unreadable],
  ] as const)('%s', async (_name, payments, reason) => {
    const order = withMeta([{ key: '_wcpos_completed_at', value: '2026-12-01T10:00:00' }, payments], pending);
    const snapshot = await shop({ order }).read();
    expect(snapshot?.status).toBeUndefined();
    expect(snapshot?.readOnly?.status).toStrictEqual({ value: { ...PENDING, options: [] }, reason });
  });

  it('E4 completed sale with an awaiting attempt, no ledger and a paid date', async () => {
    // The paid date closes Cancelled, so the snapshot has no writable status; without it Cancelled is offered and `status` is defined.
    const order = withMeta(
      [{ key: '_wcpos_completed_at', value: '2026-12-01T10:00:00' }, awaitingAttempt],
      { ...pending, date_paid: '2026-12-01T10:00:00' },
    );
    const snapshot = await shop({ order }).read();
    expect(snapshot?.status).toBeUndefined();
    expect(snapshot?.readOnly?.status).toStrictEqual({ value: { ...PENDING, options: [] }, reason: inMotion });
  });

  it('A7 refuses On hold without a push for an awaiting attempt', async () => {
    const store = shop({ order: pendingAwaiting });
    expect(await store.update(status('on-hold', 'pending'))).toEqual({ status: 'refused', code: 'order_state' });
    expect(store.posts()).toEqual([]);
  });

  it('H8 refuses On hold without a push after capture', async () => {
    const store = shop({ order: pendingCaptured });
    expect(await store.update(status('on-hold', 'pending'))).toEqual({ status: 'refused', code: 'order_state' });
    expect(store.posts()).toEqual([]);
  });

  it('H9 refuses On hold without a retry when a 409 shows a capture', async () => {
    const current = { ...answerConflict.current, ...pending, meta_data: pendingCaptured.meta_data };
    const store = shop({ order: withMeta([], pending), pushes: [conflict(current), saved()] });
    expect(await store.update(status('on-hold', 'pending'))).toEqual({ status: 'refused', code: 'order_state' });
    expect(store.posts()).toHaveLength(1);
  });
});

describe('wooOrderEdit condition 4 (Cancelled only with no money on the order)', () => {
  const blocked = (reason: string) => [{ value: 'cancelled', label: 'Cancelled', reason }];

  const paidDate = '2026-12-01T10:00:00';
  it.each([
    ['R-empty-paid', withMeta([ledger([])], { date_paid: paidDate })],
    ['R-voided-gmt', withMeta([ledger([payment('voided')])], { date_paid_gmt: paidDate })],
    ['R-unknown', withMeta([ledger([{ status: 'refunded' }])])],
    ['R-absent-date', withMeta([], { date_paid: undefined })],
    ['R-gmt-only', withMeta([], { date_paid_gmt: paidDate })],
    ['R-txn', withMeta([], { transaction_id: 'ch_1' })],
    ['R-refunds', withMeta([], { refunds: [{ id: 9, total: '-1.00' }] })],
  ] as const)('%s: Cancelled is unavailable until the payment is refunded', async (_id, order) => {
    const snapshot = await shop({ order }).read();
    expect(snapshot?.status?.options).toEqual([PENDING, ON_HOLD]);
    expect(snapshot?.status?.unavailable).toStrictEqual(blocked('Refund the payment first'));
  });

  it('R-failed-ok: failed and voided rows without other payment evidence offer Cancelled', async () => {
    const snapshot = await shop({ order: withMeta([ledger([payment('failed'), payment('voided')])], { refunds: [] }) }).read();
    expect(snapshot?.status?.options).toEqual([PENDING, ON_HOLD, CANCELLED]);
    expect(snapshot?.status?.unavailable).toBeUndefined();
  });

  it('R-mixed: a captured row and a statusless row make the ledger unreadable', async () => {
    const snapshot = await shop({ order: withMeta([ledger([{ status: 'captured' }, {}])]) }).read();
    expect(snapshot?.status?.options).toEqual([PENDING, ON_HOLD]);
    expect(snapshot?.status?.unavailable).toStrictEqual(blocked("Can't check payments"));
  });

  it('N2-c / c4a condition 4: one captured row hides Cancelled and lists it unavailable: Refund the payment first', async () => {
    const snapshot = await shop({ order: onHoldCaptured }).read();
    expect(snapshot?.status?.options.map(({ value }) => value)).toEqual(['pending', 'on-hold']);
    expect(snapshot?.status?.unavailable).toStrictEqual(blocked('Refund the payment first'));
  });

  it('c4b condition 4: status -> cancelled with a captured row is refused order_state and sends no push', async () => {
    const store = shop({ order: onHoldCaptured, pushes: [saved()] });
    expect(await store.update(status('cancelled'))).toEqual({ status: 'refused', code: 'order_state' });
    expect(store.posts()).toEqual([]);
  });

  it.each([
    ['c4c', [payment('captured'), payment('pending')], 'Payment in progress. Finish or cancel it first.'],
    ['N2-a', [payment('authorized')], 'Payment in progress. Finish or cancel it first.'],
    ['N2-b', [payment('pending'), payment('captured')], 'Payment in progress. Finish or cancel it first.'],
    ['N2-d', [payment('authorized'), {}], "Can't check payments"],
  ] as const)('%s: unreadable payments take precedence over in-progress payments, then other money', async (_id, rows, reason) => {
    const snapshot = await shop({ order: withMeta([ledger(rows)]) }).read();
    expect(snapshot?.status?.options.map(({ value }) => value)).toEqual(['pending', 'on-hold']);
    expect(snapshot?.status?.unavailable).toStrictEqual(blocked(reason));
  });

  it('c4d condition 4: only failed and voided rows offer Cancelled', async () => {
    const snapshot = await shop({ order: withMeta([ledger([payment('voided'), payment('failed')])]) }).read();
    expect(snapshot?.status?.options).toEqual([PENDING, ON_HOLD, CANCELLED]);
    expect(snapshot?.status?.unavailable).toBeUndefined();
  });

  it('c4e condition 4: an unreadable ledger hides Cancelled with Can\'t check payments', async () => {
    for (const meta of [[ledger([], 2)], [ledger({ 0: payment('voided') })], [ledger([payment('voided'), payment(undefined)])],
      [ledger([]), ledger([payment('captured')])]]) {
      const snapshot = await shop({ order: withMeta(meta) }).read();
      expect(snapshot?.status?.options.map(({ value }) => value)).toEqual(['pending', 'on-hold']);
      expect(snapshot?.status?.unavailable).toStrictEqual(blocked('Can\'t check payments'));
    }
  });

  it('c4f condition 4: no ledger and a date_paid hides Cancelled with Refund the payment first', async () => {
    const snapshot = await shop({ order: withMeta([], { date_paid: '2026-12-01T10:00:00' }) }).read();
    expect(snapshot?.status?.options.map(({ value }) => value)).toEqual(['pending', 'on-hold']);
    expect(snapshot?.status?.unavailable).toStrictEqual(blocked('Refund the payment first'));
  });
});

describe('wooOrderEdit 409 narrowing', () => {
  it('R-retry-paid: a newly paid date on an empty ledger refuses the cancel without a retry', async () => {
    const current = { ...answerConflict.current, date_paid: '2026-12-01T10:00:00' };
    const store = shop({ pushes: [conflict(current), saved()] });
    expect(await store.update(status('cancelled'))).toEqual({ status: 'refused', code: 'order_state' });
    expect(store.posts()).toEqual([pushStatusCancelled]);
  });

  it('n1 409: current still has the field at from: one retry with currentRevision and a new mutationId, saved', async () => {
    const store = shop({ pushes: [conflict(answerConflict.current), saved()] });
    expect((await store.update(status('pending'))).status).toBe('saved');
    const [first, second] = store.posts();
    expect(store.posts()).toHaveLength(2);
    expect(first).toEqual(pushStatusPending);
    expect(second).toEqual({ ...pushStatusPending, mutationId: '00000000-0000-4000-8000-000000000002', baseRevision: rev('6') });
    expect(second.mutationId).not.toBe(first.mutationId);
  });

  it('n2 409: current moved the edited field: no retry, conflict with the current snapshot', async () => {
    const store = shop({ pushes: [conflict({ ...answerConflict.current, customer_note: 'Moved note' }), saved()] });
    expect(await store.update(note('Ring the bell'))).toEqual({
      status: 'conflict', snapshot: expect.objectContaining({ customerNote: 'Moved note', revision: rev('6') }),
    });
    expect(store.posts()).toHaveLength(1);
  });

  it('n3 409: cancel over a landed capture (current has a captured row, status still at from): no retry, refused order_state', async () => {
    const captured = { ...answerConflict.current, meta_data: onHoldCaptured.meta_data };
    const store = shop({ pushes: [conflict(captured), saved()] });
    expect(await store.update(status('cancelled'))).toEqual({ status: 'refused', code: 'order_state' });
    expect(store.posts()).toEqual([pushStatusCancelled]);
  });

  it('n4 409 twice: conflict after exactly two POSTs', async () => {
    const store = shop({ pushes: [conflict(answerConflict.current), conflict(answerConflict.current, rev('7')), saved()] });
    expect(await store.update(status('pending'))).toEqual({
      status: 'conflict', snapshot: expect.objectContaining({ status: expect.objectContaining({ value: 'on-hold' }), revision: rev('7') }),
    });
    expect(store.posts()).toHaveLength(2);
  });

  it('n5 409 on another field only: the note retry goes through', async () => {
    const store = shop({ pushes: [conflict(answerConflict.current), saved()] });
    expect((await store.update(note('Ring the bell'))).status).toBe('saved');
    expect(store.posts().map(({ baseRevision }) => baseRevision)).toEqual([rev('1'), rev('6')]);
  });
});

describe('wooOrderEdit core decisions before any request', () => {
  it('d1 already: the store already has to, no push', async () => {
    const store = shop({ pushes: [saved()] });
    expect(await store.update(note('Leave at the door', 'Old note'))).toEqual({ status: 'already', snapshot: await shop().read() });
    expect(store.posts()).toEqual([]);
  });

  it('d2 conflict: the read moved the field off from, no push', async () => {
    const store = shop({ pushes: [saved()] });
    expect(await store.update(note('New note', 'Old note'))).toEqual({ status: 'conflict', snapshot: await shop().read() });
    expect(store.posts()).toEqual([]);
  });

  it('d3 invalid: a shipping address with an email is refused before any request', async () => {
    const store = shop({ pushes: [saved()] });
    expect(await store.update({ field: 'shippingAddress', from: SHIPPING, to: { ...SHIPPING, email: 'live.test@example.com' } }))
      .toEqual({ status: 'refused', code: 'invalid' });
    expect(await store.update({ field: 'customer', from: LIVE, to: { id: '8', label: 'Test Live' },
      shippingAddress: { from: SHIPPING, to: { ...SHIPPING, email: 'live.test@example.com' } } })).toEqual({ status: 'refused', code: 'invalid' });
    expect(store.calls).toEqual([]);
  });
});

describe('wooOrderEdit refusals', () => {
  const answer = async (reply: Response | Error, change = note('Ring the bell')) => {
    const store = shop({ pushes: [reply] });
    const result = store.update(change);
    return { result, store };
  };

  it('x1 404 woo_rxdb_sync_record_not_found is refused not_found', async () => {
    const { result } = await answer(json(404, { code: 'woo_rxdb_sync_record_not_found', message: 'No record for recordId.' }));
    expect(await result).toEqual({ status: 'refused', code: 'not_found' });
  });

  it('x2 403 rest_forbidden is refused forbidden', async () => {
    const { result } = await answer(json(403, { code: 'rest_forbidden', message: 'Sorry, you are not allowed to do that.' }));
    expect(await result).toEqual({ status: 'refused', code: 'forbidden', message: 'Sorry, you are not allowed to do that.' });
  });

  it('x3 422 wcpos_status_not_pushable is refused order_state with the store\'s message', async () => {
    const message = `Order status is not pushable. ${'x'.repeat(300)}`;
    const { result } = await answer(json(422, { code: 'wcpos_status_not_pushable', message }));
    expect(await result).toEqual({ status: 'refused', code: 'order_state', message: message.slice(0, 200) });
  });

  it('x4 422 wcpos_money_in_motion is refused order_state', async () => {
    const { result } = await answer(json(422, { code: 'wcpos_money_in_motion', message: 'A payment is in progress.' }), status('cancelled'));
    expect(await result).toEqual({ status: 'refused', code: 'order_state', message: 'A payment is in progress.' });
  });

  it('x5 422 wcpos_tax_location_locked is refused order_state', async () => {
    const { result } = await answer(json(422, { code: 'wcpos_tax_location_locked' }));
    expect(await result).toEqual({ status: 'refused', code: 'order_state' });
  });

  it('x6 400 rest_invalid_param (bad billing email) is refused invalid', async () => {
    const { result } = await answer(json(400, { code: 'rest_invalid_param', message: 'Invalid parameter(s): billing' }),
      { field: 'billingAddress', from: BILLING, to: { ...BILLING, email: 'not-an-email' } });
    expect(await result).toEqual({ status: 'refused', code: 'invalid', message: 'Invalid parameter(s): billing' });
  });

  it('x7 401 throws ConnectorUnauthorizedError', async () => {
    const { result } = await answer(json(401, { code: 'rest_not_logged_in' }));
    await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
  });

  it('x8 409 woo_rxdb_sync_record_locked, 503 and a network failure throw (never queued, never refused)', async () => {
    for (const [reply, what] of [[json(409, { code: 'woo_rxdb_sync_record_locked' }), 'woo_rxdb_sync_record_locked'],
      [json(503, {}), 'HTTP 503'], [new Error('offline'), 'HTTP 0']] as const) {
      const { result, store } = await answer(reply);
      await expect(result).rejects.toThrow(`connector-woocommerce: order edit write failed (${what})`);
      await expect(result).rejects.not.toBeInstanceOf(ConnectorUnauthorizedError);
      expect(store.posts()).toHaveLength(1);
    }
  });

  it('x9 read: 401 on the orders read throws ConnectorUnauthorizedError; a 500 throws', async () => {
    await expect(shop({ orders: () => json(401, {}) }).read()).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(shop({ site: () => json(403, {}) }).read()).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(shop({ orders: () => json(500, {}) }).read()).rejects.toThrow('connector-woocommerce: order edit read failed (HTTP 500)');
    await expect(shop({ orders: () => new Error('offline') }).read()).rejects.toThrow('connector-woocommerce: order edit read failed (HTTP 0)');
  });
});

describe('wooOrderEdit wiring', () => {
  it('w1 woocommerceConnector.orderEdit lists the five fields', () => {
    expect(woocommerceConnector.orderEdit?.fields).toEqual(['customerNote', 'customer', 'billingAddress', 'shippingAddress', 'status']);
  });
});
