// @vitest-environment node
import { expect, it, onTestFinished } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createWooRefundTransport, wooRefundToStore } from '@tallyui/connector-woocommerce';
import type { OrderRefundEnvelope } from '@tallyui/core';
import { addPosRefundCollection, RefundAnswerPendingError, submitOrderRefund } from '@tallyui/pos';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const id = '019965af-0000-7000-8000-000000000003';
const otherId = '019965af-0000-7000-8000-000000000004';
const newId = '019965af-0000-7000-8000-000000000005';
const createdAt = '2026-12-22T10:00:00Z';
const tenMinutes = 10 * 60_000;
const orderRead = `GET ${baseUrl}/orders?include=11&per_page=1&dp=6`;
const refundsRead = `GET ${baseUrl}/refunds?parent=11&per_page=100&dp=6&page=1`;
const post = `POST ${baseUrl}/orders/11/refunds`;
const resend = [refundsRead, orderRead, post];
const lost = { kind: 'unknown', reason: 'network' };
type Refusal = readonly [status: number, code: string];
const cannotCreate: Refusal = [403, 'woocommerce_rest_cannot_create'];
const noOrder: Refusal = [404, 'woocommerce_rest_shop_order_invalid_id'];
const noRoute: Refusal = [404, 'rest_no_route'];

/** Refunds one of three units, each of `unit` items. The first `failures` POSTs throw; after the first, the store also shows refund 91.
 * `refused` names the POSTs (1 is the first) that the store answers with a refusal instead. */
async function setup({ method = 'pos_card', refundKey = otherId, failures = 1, refused = {}, unit = 1 }: {
  method?: 'pos_card' | 'stripe'; refundKey?: string | null; failures?: number; refused?: Partial<Record<number, Refusal>>; unit?: number;
} = {}) {
  const db = await createRxDatabase({
    name: `wooresend${Math.random().toString(36).slice(2)}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
  });
  onTestFinished(async () => { await db.remove(); });
  const refunds = await addPosRefundCollection(db);

  const envelope: OrderRefundEnvelope = {
    id, type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
    payload: {
      orderId: '11', clientRefundId: id, createdAt, registerId: 'register', sessionId: 'session',
      lines: [{ orderLineId: '41', quantity: unit, restock: false }], shippingMinor: 0, adjustmentMinor: 0,
      totalMinor: 1200, destination: 'original_method', reason: 'Damaged',
    },
  };
  const refund91 = {
    id: 91, parent_id: 11, amount: '12.00', date_created_gmt: '2026-12-22T10:01:00',
    meta_data: refundKey === null ? [] : [{ key: '_pos_refund_idempotency_key', value: refundKey }],
    line_items: [{ id: 51, quantity: -unit, total: '-10.900000', total_tax: '-1.100000', meta_data: [{ key: '_refunded_item_id', value: '41' }] }],
  };
  const calls: string[] = [];
  const posts: { key: string | null; body: string }[] = [];
  // Each unit costs 12.00, but the second unit's tax rounds differently, so a wire built after refund 91 has another body.
  const order = () => ({
    id: 11, currency: 'USD', date_created_gmt: '2026-12-22T09:00:00', total: '36', total_tax: '3.29',
    discount_total: '0', discount_tax: '0', refunds: posts.length ? [{ id: 91, total: '-12.00' }] : [],
    payment_method: method, payment_method_title: 'Card',
    line_items: [{ id: 41, quantity: 3 * unit, subtotal: '32.71', subtotal_tax: '3.29', total: '32.71', total_tax: '3.29',
      taxes: [{ id: 1, total: '3.29' }] }],
    meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [{ id: 'p1', method_id: method, amount: '36.00',
      status: 'captured', capture_mode: method === 'stripe' ? 'webview' : 'manual', kind: 'external' }] } }],
  });
  const answer = { id: 92, amount: '12.00', order_id: 11, refund_result: {
    destination: 'original_method', gateway_id: method,
    allocations: [{ payment_id: 'p1', method_id: method, amount: '12.00', status: 'succeeded' }],
  } };
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const request = `${init?.method} ${url}`;
    calls.push(request);
    if (request === orderRead) return Response.json([order()]);
    if (request === refundsRead) return Response.json(posts.length ? [refund91] : []);
    if (request !== post) throw Error(`Unexpected request: ${request}`);
    posts.push({ key: new Headers(init?.headers).get('X-WCPOS-Idempotency-Key'), body: String(init?.body) });
    const refusal = refused[posts.length];
    if (refusal) return Response.json({ code: refusal[1], message: 'Sorry.' }, { status: refusal[0] });
    if (posts.length <= failures) throw Error('Connection lost');
    return Response.json(answer, { status: 201 });
  };

  let time = Date.parse(createdAt);
  const buildWire = (payload = envelope.payload) =>
    wooRefundToStore({ baseUrl, connectorId: 'woocommerce', headers: {}, fetch }, payload,
      { currency: 'USD', partQuantities: unit !== 1 });
  const transport = createWooRefundTransport({ baseUrl, fetch, getHeaders: () => ({}), now: () => time });
  const wire = await buildWire();
  /** Submits and returns the outcome with the requests this call made. */
  const submit = async (args: { envelope?: OrderRefundEnvelope; wire?: typeof wire } = {}) => {
    calls.length = 0;
    const { outcome } = await submitOrderRefund({ refunds, transport, envelope, wire, now: () => new Date(time).toISOString(), ...args });
    return { outcome, calls: [...calls] };
  };
  const record = async (refundId = id) => (await refunds.findOne(refundId).exec(true)).toMutableJSON();
  /** Submits another refund of the same order, under its own id and key. */
  const submitNew = async () => {
    const payload = { ...envelope.payload, clientRefundId: newId };
    return submit({ envelope: { ...envelope, id: newId, payload }, wire: await buildWire(payload) });
  };

  const first = refused[1];
  expect(await submit()).toEqual({ outcome: first ? { kind: 'refused', status: first[0], reason: first[1] } : lost, calls: [post] });
  expect(await record()).toMatchObject({ status: first ? 'unsent' : 'pending', commandId: id });
  time += tenMinutes;
  return { envelope, wire, buildWire, submit, submitNew, record, calls, posts, wait: () => { time += tenMinutes; } };
}

it('S1 resends the same key and body when the store shows a refund with another key', async () => {
  const { submit, record, posts } = await setup();
  expect(await submit()).toMatchObject({ outcome: { kind: 'applied' }, calls: resend });
  expect(posts).toHaveLength(2);
  expect(posts[0].key).toBe(id);
  expect(posts[1]).toEqual(posts[0]);
  expect(await record()).toMatchObject({ status: 'applied', commandId: id, result: { totalMinor: 1200 } });
});

it('S2 resends the stored wire, not one built again', async () => {
  const { wire, buildWire, submit, record, posts } = await setup();
  const rebuilt = await buildWire();
  expect(rebuilt).toMatchObject({ knownRefundIds: ['91'] });
  expect(rebuilt).not.toMatchObject({ body: (wire as unknown as { body: object }).body });
  expect(await submit({ wire: rebuilt })).toMatchObject({ outcome: { kind: 'applied' }, calls: resend });
  expect(posts).toHaveLength(2);
  expect(posts[0].key).toBe(id);
  expect(posts[1]).toEqual(posts[0]);
  const { status, envelope } = await record();
  expect(status).toBe('applied');
  expect(envelope.wire).toEqual(wire);
});

it('S3 keeps the key and body through a second lost answer', async () => {
  const { submit, record, posts, wait } = await setup({ failures: 2 });
  expect(await submit()).toEqual({ outcome: lost, calls: resend });
  expect((await record()).status).toBe('pending');
  wait();
  expect(await submit()).toMatchObject({ outcome: { kind: 'applied' }, calls: resend });
  expect(posts[0].key).toBe(id);
  expect(posts).toEqual([posts[0], posts[0], posts[0]]);
  expect((await record()).status).toBe('applied');
});

it('S4 refuses another envelope id while the answer is unknown', async () => {
  const { envelope, submit, record, calls } = await setup();
  await expect(submit({ envelope: { ...envelope, id: otherId } })).rejects.toBeInstanceOf(RefundAnswerPendingError);
  expect(calls).toEqual([]);
  expect(await record()).toMatchObject({ status: 'pending', commandId: id });
});

it.each([
  ['S5 a payment through a provider', { method: 'stripe' }, 'gateway'],
  ['S6 a refund without a key', { refundKey: null }, 'possible_match'],
] as const)('%s is never sent again', async (_title, options, reason) => {
  const { submit, record, posts } = await setup(options);
  expect(await submit()).toEqual({ outcome: { kind: 'unknown', reason }, calls: [refundsRead, orderRead] });
  expect(posts).toHaveLength(1);
  expect((await record()).status).toBe('pending');
});

it('IP1 resends a part-quantity refund with the same key and body', async () => {
  const { submit, record, posts } = await setup({ unit: 0.5 });
  expect(await submit()).toMatchObject({ outcome: { kind: 'applied' }, calls: resend });
  expect(posts).toHaveLength(2);
  expect(posts[0].key).toBe(id);
  expect(JSON.parse(posts[0].body)).toMatchObject({ amount: '12.00', line_items: [{ id: 41, quantity: 0.5 }] });
  expect(posts[1]).toEqual(posts[0]);
  expect(await record()).toMatchObject({ status: 'applied', commandId: id, result: { totalMinor: 1200 } });
});

it.each([
  ['P1', cannotCreate], ['P3', noOrder],
] as const)('R7 a first send refused with %s does not block another refund of the order', async (_, refusal) => {
  const { submitNew, record, posts } = await setup({ refused: { 1: refusal } });
  expect(await submitNew()).toMatchObject({ outcome: { kind: 'applied' }, calls: [post] });
  expect(posts.map(({ key }) => key)).toEqual([id, newId]);
  expect((await record(newId)).status).toBe('applied');
  expect(await record()).toMatchObject({ status: 'unsent', error: { code: 'refused', message: refusal[1], data: { status: refusal[0] } } });
});

it.each([
  ['P1', cannotCreate], ['P4', noRoute],
] as const)('R8 a first send refused with %s goes again under the same key and body', async (_, refusal) => {
  const { submit, record, posts } = await setup({ refused: { 1: refusal } });
  expect(await submit()).toMatchObject({ outcome: { kind: 'applied' }, calls: [post] });
  expect(posts).toHaveLength(2);
  expect(posts[0].key).toBe(id);
  expect(posts[1]).toEqual(posts[0]);
  expect(await record()).toMatchObject({ status: 'applied', commandId: id, result: { totalMinor: 1200 } });
});

// The refusal says nothing about the lost first send, so a new refund could pay the customer twice.
it.each([
  ['P1', cannotCreate], ['P3', noOrder], ['P4', noRoute],
] as const)('R9 a resend refused with %s after a lost answer keeps the order held', async (_, refusal) => {
  const { submit, submitNew, record, calls, posts } = await setup({ refused: { 2: refusal } });
  expect((await submit()).calls).toEqual(resend);
  expect(posts).toHaveLength(2);
  expect(posts[0].key).toBe(id);
  expect(posts[1]).toEqual(posts[0]);
  expect(await record()).toMatchObject({ status: 'pending', commandId: id });
  await expect(submitNew()).rejects.toBeInstanceOf(RefundAnswerPendingError);
  expect(calls).toEqual([]);
  expect(posts).toHaveLength(2);
});
