import { expect, it } from 'vitest';
import { parseCommandResult, type OrderRefundEnvelope, type OrderRefundPayload } from '@tallyui/core';
import { createWooRefundTransport, wooRefundToStore } from '../index';
import type { WooRefundData } from './refund-wire';
import type { WooTransportOutcome } from './transport';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const id = '019965af-0000-7000-8000-000000000003';
const payload: OrderRefundPayload = {
  orderId: '11', clientRefundId: id, createdAt: '2026-12-22T10:00:00Z', registerId: 'r', sessionId: 's',
  lines: [{ orderLineId: '41', quantity: 1, restock: false }], shippingMinor: 0, adjustmentMinor: 0,
  totalMinor: 1200, destination: 'original_method', reason: 'Damaged',
};
const envelope: OrderRefundEnvelope = { id, type: 'order.refund', version: 1, createdAt: payload.createdAt, deviceId: 'd', attempt: 1, payload };
const payment = (method_id: string, id = 'p1', amount = '12.00') => ({
  id, method_id, amount, status: 'captured', capture_mode: method_id.startsWith('pos_') ? 'manual' : 'webview',
  kind: method_id === 'cod' || method_id === 'pos_cash' ? 'cash' : 'external',
});
const leg = (p: ReturnType<typeof payment>, status = 'succeeded', error?: string) => ({
  payment_id: p.id, method_id: p.method_id, amount: p.amount, status, ...(error ? { error } : { provider_ref: 'ref' }),
});
const cod = payment('cod'), card = payment('pos_card'), split = [payment('pos_card', 'p1', '7.00'), payment('pos_cash', 'p2', '5.00')];

async function stored(payments = [card], destination: OrderRefundPayload['destination'] = 'original_method', gateway = payments[0]?.method_id ?? 'stripe') {
  const order = { id: 11, currency: 'USD', date_created_gmt: '2026-12-20T10:00:00', total: '12', total_tax: '0',
    discount_total: '0', discount_tax: '0', refunds: [], payment_method: gateway, payment_method_title: 'Store title',
    line_items: [{ id: 41, quantity: 1, subtotal: '12', subtotal_tax: '0', total: '12', total_tax: '0', taxes: [] }],
    meta_data: payments.length ? [{ key: '_wcpos_payments', value: { schema: 1, payments } }] : [] };
  const expected = ['orders?include=11&per_page=1&dp=6', 'refunds?parent=11&per_page=100&dp=6&page=1'];
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const n = calls.push(`${init?.method} ${url}`) - 1;
    if (n >= expected.length || calls[n] !== `GET ${baseUrl}/${expected[n]}`) throw Error('Unexpected request');
    return Response.json(n === 0 ? [order] : []);
  };
  const wire = await wooRefundToStore({ baseUrl, connectorId: 'woocommerce', headers: {}, fetch }, { ...payload, destination }, { currency: 'USD' });
  expect(calls).toHaveLength(2);
  return { ...envelope, payload: wire } as unknown as OrderRefundEnvelope;
}

const answer = (allocations?: unknown, gateway_id = 'pos_card', destination = 'original_method') => ({
  id: 90, amount: '12.00', order_id: 11, refund_result: { mode: 'api', destination, gateway_id, api_refund: destination === 'original_method', allocations },
});
const created = (body: unknown) => Response.json(body, { status: 201 });

async function send(batch: OrderRefundEnvelope[], ...answers: (Response | Error | 'timeout')[]) {
  const calls: RequestInit[] = [], routes: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    routes.push(`${init?.method} ${url}`);
    const response = answers[calls.push(init ?? {}) - 1];
    if (!response || routes.at(-1) !== `POST ${baseUrl}/orders/11/refunds`) throw Error('Unexpected request');
    if (response instanceof Error) throw response;
    if (response === 'timeout') return new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')));
    });
    return response;
  };
  const outcome = await createWooRefundTransport({ baseUrl, fetch, timeoutMs: 20, getHeaders: () => ({ Authorization: 'test' }) }).send(batch);
  expect(routes).toEqual(answers.map(() => `POST ${baseUrl}/orders/11/refunds`));
  return { calls, outcome };
}

function applied(outcome: WooTransportOutcome) {
  if (outcome.kind !== 'results') throw Error('Expected results');
  expect(outcome.results).toHaveLength(1);
  const result = parseCommandResult(outcome.results[0]);
  expect(result).toEqual(outcome.results[0]);
  expect(result).toMatchObject({ id, status: 'applied' });
  return result.refund!;
}

it('S6 keeps the page cash method for an original COD refund', async () => {
  const { outcome } = await send([await stored([cod])], created(answer([leg(cod)], 'cod')));
  expect(applied(outcome)).toStrictEqual({ byMethod: { cod: 1200 }, totalMinor: 1200,
    pageMethods: { cod: { methodId: 'cod', name: 'Store title', cash: true } },
    refunds: [{ id: '90', paymentId: 'p1', totalMinor: 1200, state: 'succeeded' }] });
});

it('S11 reports only the returned leg and keeps the failed amount and message owed', async () => {
  const { outcome } = await send([await stored(split)], created(answer([leg(split[0]), leg(split[1], 'failed', 'Declined')])));
  expect(applied(outcome)).toStrictEqual({ byMethod: { external: 700 }, totalMinor: 700,
    refunds: [{ id: '90', paymentId: 'p1', totalMinor: 700, state: 'succeeded' }],
    owed: [{ paymentId: 'p2', methodId: 'pos_cash', totalMinor: 500, message: 'Declined' }] });
});

it.each([
  ['S1', 'pos_card', 'external'],
  ['S2', 'pos_cash', 'cash'],
])('%s counts till %s under %s', async (_, method, key) => {
  const p = payment(method);
  const { outcome } = await send([await stored([p])], created(answer([leg(p)], method)));
  expect(applied(outcome)).toStrictEqual({ byMethod: { [key]: 1200 }, totalMinor: 1200,
    refunds: [{ id: '90', paymentId: 'p1', totalMinor: 1200, state: 'succeeded' }] });
});

it.each([['S3', 'pos_card'], ['S4', 'stripe']])('%s returns %s in cash without allocations', async (_, method) => {
  const { outcome } = await send([await stored([payment(method)], 'cash')], created(answer(undefined, method, 'cash')));
  expect(applied(outcome)).toStrictEqual({ byMethod: { cash: 1200 }, totalMinor: 1200,
    refunds: [{ id: '90', paymentId: 'cash', totalMinor: 1200, state: 'succeeded' }] });
});

it.each([
  ['S5', 'soak_sim_terminal', 'soak_sim_terminal'],
  ['S16', 'cash', 'external:cash'],
  ['S16', 'external', 'external:external'],
])('%s keeps noncash page gateway %s under %s', async (_, methodId, key) => {
  const p = payment(methodId);
  const { outcome } = await send([await stored([p])], created(answer([leg(p)], methodId)));
  expect(applied(outcome)).toStrictEqual({ byMethod: { [key]: 1200 }, totalMinor: 1200,
    pageMethods: { [key]: { methodId, name: 'Store title', cash: false } },
    refunds: [{ id: '90', paymentId: 'p1', totalMinor: 1200, state: 'succeeded' }] });
});

it('S7 keeps page COD on a cash destination', async () => {
  const { outcome } = await send([await stored([cod], 'cash')], created(answer([leg(cod)], 'cod', 'cash')));
  expect(applied(outcome)).toStrictEqual({ byMethod: { cod: 1200 }, totalMinor: 1200,
    pageMethods: { cod: { methodId: 'cod', name: 'Store title', cash: true } },
    refunds: [{ id: '90', paymentId: 'p1', totalMinor: 1200, state: 'succeeded' }] });
});

it('S8 counts the unallocated remainder as cash', async () => {
  const p = payment('cod', 'p1', '7.00');
  const { outcome } = await send([await stored([p, split[1]], 'cash')], created(answer([leg(p)], 'cod', 'cash')));
  expect(applied(outcome)).toStrictEqual({ byMethod: { cod: 700, cash: 500 }, totalMinor: 1200,
    pageMethods: { cod: { methodId: 'cod', name: 'Store title', cash: true } },
    refunds: [{ id: '90', paymentId: 'p1', totalMinor: 700, state: 'succeeded' },
      { id: '90', paymentId: 'cash', totalMinor: 500, state: 'succeeded' }] });
});

it('S9 attributes a web payment without a ledger or allocations to the gateway', async () => {
  const { outcome } = await send([await stored([])], created(answer(undefined, 'stripe')));
  expect(applied(outcome)).toStrictEqual({ byMethod: { stripe: 1200 }, totalMinor: 1200,
    pageMethods: { stripe: { methodId: 'stripe', name: 'Store title', cash: false } },
    refunds: [{ id: '90', paymentId: 'stripe', totalMinor: 1200, state: 'succeeded' }] });
});

it('S10 counts pending as returned and preserves each state', async () => {
  const { outcome } = await send([await stored(split)], created(answer([leg(split[0]), leg(split[1], 'pending')])));
  expect(applied(outcome)).toStrictEqual({ byMethod: { external: 700, cash: 500 }, totalMinor: 1200,
    refunds: [{ id: '90', paymentId: 'p1', totalMinor: 700, state: 'succeeded' },
      { id: '90', paymentId: 'p2', totalMinor: 500, state: 'pending' }] });
});

it('S12 keeps the failed and unattempted amounts separately owed', async () => {
  const payments = [payment('pos_card', 'a', '5'), payment('stripe', 'b', '4'), payment('cod', 'c', '3')];
  const message = 'Not attempted: an earlier part of this refund failed.';
  const legs = [leg(payments[0]), leg(payments[1], 'failed', 'Declined'), leg(payments[2], 'failed', message)];
  const { outcome } = await send([await stored(payments)], created(answer(legs)));
  expect(applied(outcome)).toStrictEqual({ totalMinor: 500, byMethod: { external: 500 },
    refunds: [{ id: '90', paymentId: 'a', totalMinor: 500, state: 'succeeded' }],
    owed: [{ paymentId: 'b', methodId: 'stripe', totalMinor: 400, message: 'Declined' },
      { paymentId: 'c', methodId: 'cod', totalMinor: 300, message }] });
});

it('S13 combines by method but retains both legs', async () => {
  const payments = [split[0], payment('pos_card', 'p2', '5')];
  const { outcome } = await send([await stored(payments)], created(answer(payments.map(p => leg(p)))));
  expect(applied(outcome)).toStrictEqual({ byMethod: { external: 1200 }, totalMinor: 1200,
    refunds: [{ id: '90', paymentId: 'p1', totalMinor: 700, state: 'succeeded' },
      { id: '90', paymentId: 'p2', totalMinor: 500, state: 'succeeded' }] });
});

it.each([
  { amount: '11.99' }, { amount: '12.01' }, { status: 'failed', error: 'Declined' }, { status: 'unknown' },
  { payment_id: 'p3' }, { method_id: 'cod' }, { amount: 'bad' },
])('S14 retries an inconsistent original allocation %j', async change => {
  const { outcome } = await send([await stored()], created(answer([{ ...leg(card), ...change }])));
  expect(outcome.kind).toBe('retry');
});

it('T16 retries a 201 that names the same payment twice', async () => {
  const half = { ...leg(card), amount: '6.00' };
  const { outcome } = await send([await stored()], created(answer([half, half])));
  expect(outcome).toStrictEqual({ kind: 'retry', reason: 'bad_result' });
});

it('S14 retries cash allocations over the amount and a short total including owed', async () => {
  const over = created(answer([{ ...leg(cod), amount: '12.01' }], 'cod', 'cash'));
  expect((await send([await stored([cod], 'cash')], over)).outcome.kind).toBe('retry');
  const short = created(answer([leg(split[0]), { ...leg(split[1], 'failed', 'Declined'), amount: '4.99' }]));
  expect((await send([await stored(split)], short)).outcome.kind).toBe('retry');
});

it.each([{ id: undefined }, { amount: '12.01' }, { order_id: 12 }, { refund_result: undefined }, null])(
  'S15 retries a mismatched or unreadable success %#', async change => {
    const response = change ? created({ ...answer([leg(card)]), ...change }) : new Response('{', { status: 201 });
    expect((await send([await stored()], response)).outcome.kind).toBe('retry');
  });

it.each([
  ['S17', 422, 'wcpos_refund_refused', 'invalid_payload'],
  ['S18', 400, 'wcpos_invalid_refund_destination', 'invalid_payload'],
  ['S18', 400, 'wcpos_refund_gateway_unavailable', 'invalid_payload'],
  ['S18', 422, 'wcpos_refund_nothing_captured', 'nothing_to_refund'],
  ['S18', 400, 'wcpos_refund_not_allocatable', 'invalid_payload'],
  ['S18', 409, 'wcpos_refund_unverified_payment', 'order_state'],
] as const)('%s rejects %i %s with the store message', async (_, status, storeCode, code) => {
  const message = 'Please contact the store.';
  const { outcome } = await send([await stored()], Response.json({ code: storeCode, message }, { status }));
  const data = code === 'order_state' ? { storeCode, state: 'unverified_payment' } : { storeCode };
  expect(outcome).toStrictEqual({ kind: 'results', results: [{ id, status: 'rejected', error: { code, message, data } }] });
});

it.each([
  [409, 'wcpos_idempotency_conflict'],
  [409, 'wcpos_idempotency_in_progress'], [500, 'wcpos_refund_record_lost'], [503, 'wcpos_refund_refused'],
  [429, 'limited'], [400, 'unknown'], [403, 'other'], [409, 'unknown'], [422, 'unknown'],
  [400, 'wcpos_refund_refused'],
] as const)('S19 retries %i %s', async (status, code) => {
  expect((await send([await stored()], Response.json({ code }, { status }))).outcome.kind).toBe('retry');
});

it('S19 retries network failures and timeouts', async () => {
  const command = await stored();
  expect((await send([command], new Error('Offline'))).outcome).toEqual({ kind: 'retry', reason: 'network' });
  expect((await send([command], 'timeout')).outcome).toEqual({ kind: 'retry', reason: 'timeout' });
});

it.each([[401, 'unauthorized'], [403, 'unauthorized'], [426, 'refused']] as const)('S20 maps %i to %s', async (status, kind) => {
  const { outcome } = await send([await stored()], Response.json({ code: 'rest_forbidden' }, { status }));
  expect(outcome.kind).toBe(kind);
});

it.each([
  ['P1', 403, 'woocommerce_rest_cannot_create'],
  ['P2', 403, 'wcpos_refund_not_permitted'],
  ['P3', 404, 'woocommerce_rest_shop_order_invalid_id'],
  ['P4', 404, 'rest_no_route'],
] as const)('R1 %s refuses %i %s', async (_, status, code) => {
  const { outcome } = await send([await stored()], Response.json({ code, message: 'Sorry.', data: { status } }, { status }));
  expect(outcome).toStrictEqual({ kind: 'refused', status, reason: code });
});

it.each([
  ['P1', 403, 'woocommerce_rest_cannot_create'],
  ['P3', 404, 'woocommerce_rest_shop_order_invalid_id'],
] as const)('R2 %s refuses %i %s without a message', async (_, status, code) => {
  const { outcome } = await send([await stored()], Response.json({ code }, { status }));
  expect(outcome).toStrictEqual({ kind: 'refused', status, reason: code });
});

it.each([
  [403, 'other'], [404, 'other'],
  [404, 'woocommerce_rest_cannot_create'], [500, 'woocommerce_rest_cannot_create'],
  [403, 'woocommerce_rest_shop_order_invalid_id'], [500, 'wcpos_refund_not_permitted'],
  [500, 'woocommerce_rest_shop_order_invalid_id'], [404, 'wcpos_refund_not_permitted'],
  [403, 'rest_no_route'], [500, 'rest_no_route'],
] as const)('R4 retries %i %s', async (status, code) => {
  const { outcome } = await send([await stored()], Response.json({ code, message: 'Sorry.' }, { status }));
  expect(outcome).toStrictEqual({ kind: 'retry', reason: `status_${status}` });
});

it.each([
  ['a 403 with an empty body', 403, null],
  ['a 404 with an HTML body', 404, '<html><body>Not found</body></html>'],
] as const)('R4 retries %s', async (_, status, body) => {
  const { outcome } = await send([await stored()], new Response(body, { status }));
  expect(outcome).toStrictEqual({ kind: 'retry', reason: `status_${status}` });
});

it('R5 keeps a 401 with a refused code unauthorized', async () => {
  const { outcome } = await send([await stored()], Response.json({ code: 'woocommerce_rest_cannot_create' }, { status: 401 }));
  expect(outcome).toStrictEqual({ kind: 'unauthorized' });
});

it('R6 returns the earlier result when the second refund of a batch is refused', async () => {
  const command = await stored();
  const { outcome, calls } = await send([command, { ...command, id: 'next' }],
    created(answer([leg(card)])), Response.json({ code: 'rest_no_route', message: 'No route.' }, { status: 404 }));
  expect(applied(outcome).totalMinor).toBe(1200);
  expect(calls).toHaveLength(2);
});

it('S21 rejects ISO, foreign and incomplete wires before sending', async () => {
  const command = await stored();
  for (const payload of [envelope.payload, { ...command.payload, format: 'other' }, { ...command.payload, body: {} }, null]) {
    const { outcome } = await send([{ ...command, payload } as OrderRefundEnvelope]);
    expect(outcome).toMatchObject({ kind: 'results', results: [{ id, status: 'rejected', error: { code: 'invalid_payload' } }] });
  }
});

it.each([{ knownRefundIds: undefined }, { knownRefundIds: '90' }, { knownRefundIds: [90] }, { storeTime: NaN }, { storeTime: null }])(
  'rejects malformed stored refund evidence %j before sending', async change => {
    const command = await stored();
    const { outcome, calls } = await send([{ ...command, payload: { ...command.payload, ...change } }]);
    expect(calls).toEqual([]);
    expect(outcome).toMatchObject({ kind: 'results', results: [{ id, status: 'rejected', error: { code: 'invalid_payload' } }] });
  });

it('S22 resends exactly the stored body and key after a JSON round trip', async () => {
  const command = await stored();
  const body = JSON.stringify((command.payload as unknown as { body: unknown }).body);
  for (const copy of [command, JSON.parse(JSON.stringify(command))]) {
    const { outcome, calls } = await send([copy], created(answer([leg(card)])));
    expect(applied(outcome).totalMinor).toBe(1200);
    expect(calls[0].body).toBe(body);
    expect(calls[0].headers).toEqual({ Authorization: 'test', 'Content-Type': 'application/json', 'X-WCPOS-Idempotency-Key': id });
  }
});

it('S22 stops a batch at the first uncertain answer and returns the earlier result', async () => {
  const command = await stored();
  const { outcome, calls } = await send([command, { ...command, id: 'next' }, command], created(answer([leg(card)])), new Error('Offline'));
  expect(applied(outcome).totalMinor).toBe(1200);
  expect(calls.map(call => new Headers(call.headers).get('X-WCPOS-Idempotency-Key'))).toEqual([id, 'next']);
});

it('S4 attributes a noncash page allocation to cash on a cash destination', async () => {
  const stripe = payment('stripe');
  const { outcome } = await send([await stored([stripe], 'cash')], created(answer([leg(stripe)], 'stripe', 'cash')));
  expect(applied(outcome)).toStrictEqual({ byMethod: { cash: 1200 }, totalMinor: 1200,
    refunds: [{ id: '90', paymentId: 'p1', totalMinor: 1200, state: 'succeeded' }] });
});

it.each([['pos_cash', 'cash'], ['pos_card', 'external']])('S9 maps %s without allocations to %s', async (method, key) => {
  const { outcome } = await send([await stored([payment(method)])], created(answer([], method)));
  const refund = applied(outcome);
  expect(refund.byMethod).toStrictEqual({ [key]: 1200 });
  expect(refund.pageMethods).toBeUndefined();
});

it('S9 uses the ledger name when the gateway differs from the order method', async () => {
  const { outcome } = await send([await stored([cod], 'original_method', 'pos_card')], created(answer([], 'cod')));
  expect(applied(outcome).pageMethods).toStrictEqual({ cod: { methodId: 'cod', name: 'cod', cash: true } });
});

it.each([
  ['F2 replaces a differently cased host key with the envelope id', () => ({ 'x-wcpos-idempotency-key': 'from-host' }), {}],
  ['F3 preserves other host headers', () => ({ Authorization: 'test', 'X-Store': 'shop' }), { Authorization: 'test', 'X-Store': 'shop' }],
] as const)('%s', async (_, getHeaders, otherHeaders) => {
  const calls: RequestInit[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    calls.push(init ?? {});
    if (calls.length > 1 || init?.method !== 'POST' || url !== `${baseUrl}/orders/11/refunds`) throw Error('Unexpected request');
    return created(answer([leg(card)]));
  };
  const result = await createWooRefundTransport({ baseUrl, fetch, getHeaders }).send([await stored()]);
  expect(applied(result).totalMinor).toBe(1200);
  expect(calls).toHaveLength(1);
  expect(calls[0].headers).toStrictEqual({ ...otherHeaders, 'Content-Type': 'application/json', 'X-WCPOS-Idempotency-Key': id });
});

const gatewayStripe = { ...payment('stripe'), capture_mode: 'gateway' };
it.each([
  ['V14', 'original_method', { stripe: 1200 }, { stripe: { methodId: 'stripe', name: 'Store title', cash: false } }],
  ['V15', 'cash', { cash: 1200 }, undefined],
] as const)('%s counts a gateway payment refunded to %s', async (_, destination, byMethod, pageMethods) => {
  const { outcome } = await send([await stored([gatewayStripe], destination)], created(answer([leg(gatewayStripe)], 'stripe', destination)));
  const refund = applied(outcome);
  expect(refund.byMethod).toStrictEqual(byMethod);
  expect(refund.pageMethods).toStrictEqual(pageMethods);
});

const badLine = (change: object) => (wire: WooRefundData) => ({ body: { ...wire.body, line_items: [{ ...wire.body.line_items[0], ...change }] } });
const badPayment = (change: object) => (wire: WooRefundData) => ({ payments: [{ ...wire.payments[0], ...change }] });
it.each([
  ['V21 another amount', (wire: WooRefundData) => ({ body: { ...wire.body, amount: '11.00' } })],
  ['V22 zero quantity', badLine({ quantity: 0 })],
  ['SP2 a quantity below the grid', badLine({ quantity: 0.0000001 })],
  ['SP2 a quantity with seven places', badLine({ quantity: 0.5000001 })],
  ['SP2 a quantity with float noise', badLine({ quantity: 0.30000000000000004 })],
  ['SP2 a negative part quantity', badLine({ quantity: -0.5 })],
  ['SP2 a quantity as text', badLine({ quantity: '0.5' })],
  ['V22 unreadable refund total', badLine({ refund_total: 'bad' })],
  ['V22 tax that is not a list', badLine({ refund_tax: {} })],
  ['no provider answer', badPayment({ provider: undefined })],
  ['a provider answer of the wrong type', badPayment({ provider: 1 })],
  ['no held answer', badPayment({ held: undefined })],
  ['a held answer of the wrong type', badPayment({ held: 'captured' })],
])('rejects a stored wire with %s before sending', async (_title, damage) => {
  const command = await stored();
  const wire = command.payload as unknown as WooRefundData;
  const { outcome, calls } = await send([{ ...command, payload: { ...wire, ...damage(wire) } } as unknown as OrderRefundEnvelope]);
  expect(calls).toEqual([]);
  expect(outcome).toMatchObject({ kind: 'results', results: [{ id, status: 'rejected', error: { code: 'invalid_payload' } }] });
});

it('SP1 sends a stored part quantity as it is', async () => {
  const command = await stored();
  const wire = command.payload as unknown as WooRefundData;
  const part = { ...wire, ...badLine({ quantity: 0.5 })(wire) };
  const { outcome, calls } = await send([{ ...command, payload: part } as unknown as OrderRefundEnvelope], created(answer([leg(card)])));
  expect(applied(outcome).totalMinor).toBe(1200);
  expect(calls[0].body).toBe(JSON.stringify(part.body));
});

it('RS5 asks with one order read whether the order has had another refund', async () => {
  const command = await stored();
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    calls.push(`${init?.method} ${url}`);
    return Response.json([{ id: 11, currency: 'USD', refunds: [{ id: 91 }] }]);
  };
  const transport = createWooRefundTransport({ baseUrl, fetch, getHeaders: () => ({}) });
  expect(await transport.readRefundedSince({ envelope: { ...envelope, wire: command.payload } as unknown as OrderRefundEnvelope })).toBe('yes');
  expect(calls).toEqual([`GET ${baseUrl}/orders?include=11&per_page=1&dp=6`]);
});
