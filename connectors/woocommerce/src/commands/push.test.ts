import { describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type OrderCreateEnvelope, type OrderPushRequest, type SyncContext } from '@tallyui/core';
import { wooOrderPay } from '../order-pay';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
const pushId = uuid(1), recordId = uuid(2);
const createdAt = '2026-12-21T10:00:00.000Z';
const envelope: OrderCreateEnvelope = {
  id: uuid(3), type: 'order.create', version: 1, createdAt, deviceId: uuid(4), attempt: 1,
  payload: { clientOrderId: recordId, createdAt, currency: 'EUR', pricesIncludeTax: false,
    subtotalMinor: 300, taxMinor: 0, totalMinor: 300, payments: [],
    lines: [{ clientLineId: uuid(5), variantId: '80', quantity: 1, unitPriceMinor: 300 }] },
};
const request = { pushId, recordId, envelope };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const site = () => json(200, { wcpos_version: '2.0.7' });
const missing = () => json(404, { code: 'woo_rxdb_sync_record_not_found' });
const found = (over: Record<string, unknown> = {}) => json(409, { code: 'woo_rxdb_sync_conflict', currentRevision: 'r1',
  current: { id: 16, number: 'WEB-16', status: 'pending', currency: 'EUR', total: '3.250000',
    date_paid: null, date_paid_gmt: '', meta_data: [{ key: '_woocommerce_pos_uuid', value: recordId }], ...over } });
const ledger = (status: string) => [{ key: '_wcpos_payments', value: { schema: 1, payments: [{ status, amount: '1.00', currency: 'EUR' }] } }];
const created = () => json(201, { document: { id: 16, number: 'WEB-16', total: '3.250000' } });
const pushed = { kind: 'pushed', storeOrderId: '16', displayId: 'WEB-16', totalMinor: 325, currency: 'EUR', status: 'pending', adopted: false };
const getSite = { path: 'site', method: 'GET', body: undefined };
const read = { path: 'push/orders', method: 'POST', body: { mutationId: '019965af-0000-8000-8000-000000000001',
  operation: 'update', collection: 'orders', recordId, baseRevision: 'none', payload: {} } };

function shop(...replies: Array<Response | Error>) {
  const calls: Array<{ path: string; method?: string; body: ReturnType<typeof JSON.parse> }> = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    calls.push({ path: String(url).slice(baseUrl.length + 1), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = replies.shift();
    if (!reply || reply instanceof Error) throw reply ?? new Error('no reply queued');
    return reply;
  });
  const context: SyncContext = { connectorId: 'woocommerce', baseUrl, headers: {}, fetch };
  return { calls, push: (input: OrderPushRequest = request) => wooOrderPay.push!(context, input) };
}

describe('wooOrderPay.push', () => {
  it.each(['pending', 'pos-open'])('adopts the store order a lost answer left, without a create (%s)', async (status) => {
    const { push, calls } = shop(site(), found({ status, meta_data: ledger('voided') }));
    expect(await push()).toStrictEqual({ ...pushed, status, adopted: true });
    expect(calls).toStrictEqual([getSite, read]);
  });

  it.each([
    [{ fate: 'sent' }, { kind: 'refused', code: 'store_order_changed' }],
    [{ fate: 'paid' }, { kind: 'refused', code: 'store_order_changed' }],
    [{ fate: 'cancelled', awaiting: 'x' }, { kind: 'refused', code: 'store_order_changed' }],
    [{ fate: 'cancelled' }, { ...pushed, adopted: true }],
    [{ fate: 'bogus' }, { kind: 'refused', code: 'ledger_unreadable' }],
  ] as const)('checks the gateway attempt before adopting a pending order (%j)', async (attempt, expected) => {
    const meta_data = [{ key: '_wcpos_gateway_attempts', value: { attempts: { [uuid(6)]: attempt } } }];
    const { push, calls } = shop(site(), found({ meta_data }));
    expect(await push()).toMatchObject(expected);
    expect(calls).toStrictEqual([getSite, read]);
  });

  it('re-reads a lost create answer before any resend', async () => {
    const { push, calls } = shop(site(), missing(), new TypeError('Failed to fetch'), site(), found());
    expect(await push()).toMatchObject({ kind: 'retry' });
    expect(await push()).toStrictEqual({ ...pushed, adopted: true });
    expect(calls).toEqual([getSite, read, expect.objectContaining({ body: expect.objectContaining({ operation: 'create', mutationId: pushId }) }), getSite, read]);
  });

  it('resends the same mutation only after another no-such-record answer', async () => {
    const { push, calls } = shop(site(), missing(), json(503, {}), site(), missing(), created());
    expect(await push()).toMatchObject({ kind: 'retry' });
    expect(await push()).toStrictEqual(pushed);
    expect(calls[2].body).toMatchObject({ operation: 'create', mutationId: pushId, recordId });
    expect(calls).toStrictEqual([getSite, read, calls[2], getSite, read, calls[2]]);
  });

  it.each([200, 409])('retries when the timeout cuts off the %i response body before create', async (status) => {
    vi.useFakeTimers();
    try {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const answer = new Response(readable, { status });
      const { push, calls } = status === 200 ? shop(answer) : shop(site(), answer);
      const result = push();
      await vi.runAllTimersAsync();
      await writable.abort();
      expect(await result).toEqual({ kind: 'retry', reason: 'timeout' });
      expect(calls).toStrictEqual(status === 200 ? [getSite] : [getSite, read]);
    } finally { vi.useRealTimers(); }
  });

  it('retries an aborted 2xx create even if its body arrives', async () => {
    vi.useFakeTimers();
    try {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const { push, calls } = shop(site(), missing(), new Response(readable, { status: 201 }));
      const result = push();
      await vi.runAllTimersAsync();
      const writer = writable.getWriter();
      await writer.write(new TextEncoder().encode('{"document":{"id":16,"total":"3.25"}}'));
      await writer.close();
      expect(await result).toEqual({ kind: 'retry', reason: 'timeout' });
      expect(calls).toHaveLength(3);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    [0, 'network'], [404, 'rest_no_route'], [408, 'timeout'], [429, 'rate_limit'], [500, 'error'], [503, 'woo_rxdb_sync_record_not_found'],
    [409, 'woo_rxdb_sync_record_locked'],
  ] as const)("creates only on the store's no-such-record answer (%i %s)", async (status, code) => {
    const { push, calls } = shop(site(), status ? json(status, { code }) : new TypeError('Failed to fetch'));
    expect(await push()).toMatchObject({ kind: 'retry' });
    expect(calls).toStrictEqual([getSite, read]);
  });

  it.each([
    { date_paid: createdAt }, { date_paid_gmt: createdAt }, { status: 'processing' }, { status: 'completed' }, { status: 'cancelled' },
    { status: 'failed' },
    { meta_data: ledger('captured') }, { meta_data: ledger('authorized') }, { meta_data: ledger('pending') },
  ])('refuses an order that changed at the store (%j)', async (over) => {
    const { push, calls } = shop(site(), found(over));
    const status = 'status' in over ? over.status : 'pending';
    expect(await push()).toStrictEqual({ kind: 'refused', code: 'store_order_changed',
      message: `The store order for this sale changed at the store (status ${status}).` });
    expect(calls).toStrictEqual([getSite, read]);
  });

  it.each([
    [found({ total: 'unknown' }), { kind: 'refused', code: 'ledger_unreadable' }],
    [found({ meta_data: [...ledger('failed'), ...ledger('captured')] }), { kind: 'refused', code: 'ledger_unreadable' }],
    [found({ currency: '' }), { kind: 'retry', reason: 'bad_body' }],
    [json(409, { code: 'woo_rxdb_sync_in_progress' }), { kind: 'retry', reason: 'woo_rxdb_sync_in_progress' }],
    [json(200, {}), { kind: 'refused', code: 'read_accepted' }],
    [json(403, { code: 'rest_forbidden', message: 'Forbidden' }), { kind: 'refused', code: 'rest_forbidden', message: 'Forbidden' }],
  ] as const)('returns the read outcome without creating (%#)', async (answer, expected) => {
    const { push, calls } = shop(site(), answer);
    expect(await push()).toMatchObject(expected);
    expect(calls).toStrictEqual([getSite, read]);
  });

  it('creates the pending order under the record uuid, with no money', async () => {
    const { push, calls } = shop(site(), missing(), created());
    const inclusive = { ...envelope, payload: { ...envelope.payload, pricesIncludeTax: true } };
    expect(await push({ ...request, envelope: inclusive, local: { lines: [{ id: uuid(5), netMicros: '250000000' }] } })).toStrictEqual(pushed);
    expect(calls).toStrictEqual([getSite, read, { path: 'push/orders', method: 'POST', body: {
      mutationId: pushId, operation: 'create', collection: 'orders', recordId, baseRevision: null,
      payload: { status: 'pending', currency: 'EUR', meta_data: [{ key: '_woocommerce_pos_uuid', value: recordId }],
        line_items: [{ product_id: 80, quantity: 1, subtotal: '2.500000', total: '2.500000' }] },
    } }]);
  });

  it('returns a payload error without a create', async () => {
    const { push, calls } = shop(site(), missing());
    const inclusive = { ...envelope, payload: { ...envelope.payload, pricesIncludeTax: true } };
    expect(await push({ ...request, envelope: inclusive })).toMatchObject({ kind: 'refused', code: 'unsupported_tax_mode' });
    expect(calls).toStrictEqual([getSite, read]);
  });

  it.each([
    [created(), pushed], [json(200, { document: { id: 16, total: '3.25' } }), { ...pushed, displayId: '16' }],
    [json(201, { document: { total: '3.25' } }), { kind: 'retry' }], [json(200, { document: { id: 16 } }), { kind: 'retry' }],
    [json(200, { document: { id: 16, total: 'unreadable' } }), { kind: 'retry' }],
    [json(200, { document: { id: 16, total: '3.25', status: 'processing' } }), { kind: 'retry', reason: 'store_state' }],
    [found(), { kind: 'retry', reason: 'exists' }],
  ] as const)('maps the create answer (%#)', async (answer, expected) => {
    const { push, calls } = shop(site(), missing(), answer);
    expect(await push()).toMatchObject(expected);
    expect(calls).toHaveLength(3);
  });

  it.each([
    [400, 'wcpos_insufficient_stock', 'insufficient_stock'], [400, 'woocommerce_rest_invalid_coupon', 'coupon_invalid'],
    [400, 'wcpos_invalid_product', 'wcpos_invalid_product'], [422, 'wcpos_status_not_pushable', 'wcpos_status_not_pushable'],
    [400, 'woo_rxdb_sync_bad_envelope', 'woo_rxdb_sync_bad_envelope'], [422, undefined, 'status_422'],
    [403, 'rest_forbidden', 'rest_forbidden'], [413, undefined, 'status_413'], [415, undefined, 'status_415'],
    [426, 'wcpos_update_required', 'wcpos_update_required'], [426, undefined, null],
    [500, 'wcpos_insufficient_stock', null], [408, 'wcpos_timeout', null], [429, 'wcpos_busy', null], [0, '', null],
  ] as const)('maps a refused create (%i %s)', async (status, code, refusal) => {
    const message = 'Store refusal';
    const { push, calls } = shop(site(), missing(), status ? json(status, { code, message }) : new TypeError('Failed to fetch'));
    expect(await push()).toMatchObject(refusal ? { kind: 'refused', code: refusal, message } : { kind: 'retry' });
    expect(calls).toHaveLength(3);
  });

  it.each([0, 1, 2])('rejects unauthorized (%i)', async (step) => {
    const { push, calls } = shop(...[site(), missing()].slice(0, step), json(401, {}));
    await expect(push()).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    expect(calls).toHaveLength(step + 1);
  });

  it('retries a non-JSON site answer', async () => {
    const { push, calls } = shop(new Response('not JSON', { status: 200 }));
    expect(await push()).toEqual({ kind: 'retry', reason: 'bad_body' });
    expect(calls).toStrictEqual([getSite]);
  });

  it('refuses a store without order pay', async () => {
    const { push, calls } = shop(json(200, { wcpos_version: '2.0.6' }));
    expect(await push()).toMatchObject({ kind: 'refused', code: 'unsupported' });
    expect(calls).toStrictEqual([getSite]);
  });

  it.each([0, 404, 408, 429, 503])('retries an unavailable site (%i)', async (status) => {
    const { push, calls } = shop(status ? json(status, {}) : new TypeError('Failed to fetch'));
    expect(await push()).toEqual({ kind: 'retry', reason: status ? `status_${status}` : 'network' });
    expect(calls).toStrictEqual([getSite]);
  });

  it('adopt-only reads and never creates', async () => {
    const input = { pushId, recordId, adoptOnly: true as const };
    const { push, calls } = shop(site(), missing(), site(), found(), site(), new TypeError('Failed to fetch'));
    expect(await push({ ...input, envelope })).toStrictEqual({ kind: 'absent' });
    expect(await push({ ...input, envelope: { ...envelope, id: pushId } })).toStrictEqual({ ...pushed, adopted: true });
    expect(await push(input)).toMatchObject({ kind: 'retry' });
    expect(calls).toStrictEqual([getSite, read, getSite, read, getSite, read]);
  });

  it('an adopt-only push finds an order the store cancelled', async () => {
    const { push, calls } = shop(site(), found({ status: 'cancelled' }));
    expect(await push({ pushId, recordId, adoptOnly: true })).toStrictEqual({ ...pushed, status: 'cancelled', adopted: true });
    expect(calls).toStrictEqual([getSite, read]);
  });

  it('an adopt-only push refuses a cancelled order that holds money', async () => {
    const { push } = shop(site(), found({ status: 'cancelled', meta_data: ledger('captured') }));
    expect(await push({ pushId, recordId, adoptOnly: true })).toMatchObject({ kind: 'refused', code: 'store_order_changed' });
  });

  it('an adopt-only push finds a failed unpaid order', async () => {
    const { push, calls } = shop(site(), found({ status: 'failed' }));
    expect(await push({ pushId, recordId, adoptOnly: true })).toStrictEqual({ ...pushed, status: 'failed', adopted: true });
    expect(calls).toStrictEqual([getSite, read]);
  });

  it('an adopt-only push refuses a failed order that holds money', async () => {
    const { push } = shop(site(), found({ status: 'failed', meta_data: ledger('captured') }));
    expect(await push({ pushId, recordId, adoptOnly: true })).toMatchObject({ kind: 'refused', code: 'store_order_changed' });
  });

  it('an adopt-only push refuses any other status', async () => {
    const { push } = shop(site(), found({ status: 'processing' }));
    expect(await push({ pushId, recordId, adoptOnly: true })).toMatchObject({ kind: 'refused', code: 'store_order_changed' });
  });

  it('refuses a malformed push before any request', async () => {
    const { push, calls } = shop();
    const invalid = { kind: 'refused', code: 'invalid_payload' };
    const paid = { ...envelope, payload: { ...envelope.payload, payments: [{ clientPaymentId: uuid(6), method: 'cash' as const, amountMinor: 300 }] } };
    for (const input of [{ pushId, recordId }, { ...request, pushId: 'bad' }, { ...request, recordId: uuid(7) },
      { ...request, recordId: 'bad', envelope: { ...envelope, payload: { ...envelope.payload, clientOrderId: 'bad' } } },
      { ...request, pushId: recordId }, { ...request, pushId: envelope.id }, { ...request, envelope: paid },
      { ...request, envelope: { ...envelope, id: read.body.mutationId } },
      { ...request, pushId: '019965af-0000-8000-8000-000000000001' },
      { pushId: '019965af-0000-8000-8000-000000000001', recordId, adoptOnly: true as const },
      { pushId, recordId: 'bad', adoptOnly: true as const }]) {
      expect(await push(input)).toMatchObject(invalid);
    }
    for (const totalMinor of [0, -1]) {
      expect(await push({ ...request, envelope: { ...envelope, payload: { ...envelope.payload, totalMinor } } }))
        .toMatchObject({ kind: 'refused', code: 'nothing_due' });
    }
    expect(calls).toStrictEqual([]);
  });
});
