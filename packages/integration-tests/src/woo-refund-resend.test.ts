// @vitest-environment node
import { expect, it, onTestFinished } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createWooRefundTransport, wooRefundToStore } from '@tallyui/connector-woocommerce';
import type { OrderRefundEnvelope } from '@tallyui/core';
import { addPosRefundCollection, RefundAnswerPendingError, refundRouteMissing, submitOrderRefund } from '@tallyui/pos';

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
const message = 'This refund was not sent, because the order has had another refund in the meantime. Look at the order, and make the refund again if it is still owed.';
const refundedSince = { kind: 'refunded_since', message };
const notSent = { status: 'unsent', commandId: id, error: { code: 'refunded_since', message } };
type Refusal = readonly [status: number, code: string];
const cannotCreate: Refusal = [403, 'woocommerce_rest_cannot_create'];
const noOrder: Refusal = [404, 'woocommerce_rest_shop_order_invalid_id'];
const noRoute: Refusal = [404, 'rest_no_route'];

/** A refund as the store lists it, by default of one unit of the item that the till refunds. Of its 12.00 the tax is 1.10; item 42 has none. */
const storeRefund = (refundId: number, key: string | null, amount = '12.00', line = 41, quantity = 1, tax = line === 41 ? 1.1 : 0) => ({
  id: refundId, parent_id: 11, amount, date_created_gmt: '2026-12-22T10:01:00',
  meta_data: key === null ? [] : [{ key: '_pos_refund_idempotency_key', value: key }],
  line_items: [{ id: 51, quantity: -quantity, total: (tax - Number(amount)).toFixed(6), total_tax: (-tax).toFixed(6), meta_data: [{ key: '_refunded_item_id', value: String(line) }] }],
});
const refund91 = storeRefund(91, otherId), refund93 = storeRefund(93, 'another till');
/** Another item and another amount than the till's refund. */
const otherItem = storeRefund(91, otherId, '5.00', 42);

/** Refunds one of three units, each of `unit` items. The first `failures` POSTs throw, and those refunds are not in the store.
 * `refused` names the POSTs (1 is the first) that the store answers with a refusal instead. A refund it answers with 201 is listed from then on.
 * `known` are refunds of the order from before this one was built. */
async function setup({ method = 'pos_card', failures = 1, refused = {}, unit = 1, known = [] }: {
  method?: 'pos_card' | 'stripe'; failures?: number; refused?: Partial<Record<number, Refusal>>; unit?: number;
  known?: ReturnType<typeof storeRefund>[];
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
  let others = known;
  const made: typeof others = [];
  const listed = () => [...others, ...made];
  let faultyOrder: (() => Response) | undefined, faultyList: typeof faultyOrder;
  const calls: string[] = [];
  const posts: { key: string | null; body: string }[] = [];
  // Each unit costs 12.00, but the second unit's tax rounds differently, so a wire built while the store shows refund 91 has another body.
  const order = () => ({
    id: 11, currency: 'USD', date_created_gmt: '2026-12-22T09:00:00', total: '41', total_tax: '3.29',
    discount_total: '0', discount_tax: '0', refunds: listed().map(row => ({ id: row.id, total: `-${row.amount}` })),
    payment_method: method, payment_method_title: 'Card',
    line_items: [{ id: 41, quantity: 3 * unit, subtotal: '32.71', subtotal_tax: '3.29', total: '32.71', total_tax: '3.29',
      taxes: [{ id: 1, total: '3.29' }] },
    { id: 42, quantity: 1, subtotal: '5', subtotal_tax: '0', total: '5', total_tax: '0', taxes: [] }],
    meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments: [{ id: 'p1', method_id: method, amount: '41.00',
      status: 'captured', capture_mode: method === 'stripe' ? 'webview' : 'manual', kind: 'external' }] } }],
  });
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const request = `${init?.method} ${url}`;
    calls.push(request);
    if (request === orderRead) return faultyOrder ? faultyOrder() : Response.json([order()]);
    if (request === refundsRead) return faultyList ? faultyList() : Response.json(listed());
    if (request !== post) throw Error(`Unexpected request: ${request}`);
    const key = new Headers(init?.headers).get('X-WCPOS-Idempotency-Key');
    posts.push({ key, body: String(init?.body) });
    const refusal = refused[posts.length];
    if (refusal) return Response.json({ code: refusal[1], message: 'Sorry.' }, { status: refusal[0] });
    if (posts.length <= failures) throw Error('Connection lost');
    const { amount, line_items: [line] } = JSON.parse(String(init?.body));
    const refund = storeRefund(100 + posts.length, key, amount, line.id, line.quantity);
    made.push(refund);
    return Response.json({ id: refund.id, amount, order_id: 11, refund_result: {
      destination: 'original_method', gateway_id: method,
      allocations: [{ payment_id: 'p1', method_id: method, amount, status: 'succeeded' }],
    } }, { status: 201 });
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
  return {
    envelope, wire, buildWire, submit, submitNew, record, calls, posts, order, listed, wait: () => { time += tenMinutes; },
    /** Sets the refunds that came from elsewhere; with none, the store shows only this till's. */
    show: (...rows: typeof others) => { others = rows; },
    /** Sets a faulty answer for the order read; with none, the order can be read again. */
    breakOrder: (answer?: () => Response) => { faultyOrder = answer; },
    /** The same for the refund list. */
    breakList: (answer?: () => Response) => { faultyList = answer; },
  };
}

it('S1 does not resend when the store shows a refund with another key, and the order is free', async () => {
  const { submit, submitNew, record, posts, show } = await setup();
  show(refund91);
  expect(await submit()).toEqual({ outcome: refundedSince, calls: [refundsRead, orderRead] });
  expect(posts).toHaveLength(1);
  expect(await record()).toMatchObject(notSent);
  expect(await submitNew()).toMatchObject({ outcome: { kind: 'applied' }, calls: [post] });
  expect(posts.map(({ key }) => key)).toEqual([id, newId]);
  expect((await record(newId)).status).toBe('applied');
  expect(await record()).toMatchObject(notSent);
});

it('S2 resends the stored wire, not one built again', async () => {
  const { wire, buildWire, submit, record, posts, show } = await setup();
  show(refund91);
  const rebuilt = await buildWire();
  show();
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
  ['S5 a payment through a provider', { method: 'stripe' }, refund91, 'gateway'],
  ['S6 a refund without a key', {}, storeRefund(91, null), 'possible_match'],
] as const)('%s is never sent again', async (_title, options, row, reason) => {
  const { submit, record, posts, show } = await setup(options);
  show(row);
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
  expect(await submit()).toMatchObject({ outcome: { kind: 'applied' }, calls: [orderRead, post] });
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

// The plugin that owns the refund route is off (#3424): the till names the cause, and holds the refund as before.
it('NR1 a refund whose answer was lost stays held while the refund route is missing', async () => {
  const { envelope, buildWire, submit, record, calls, posts, breakList } = await setup();
  const before = await record();
  // Built while the list can still be read: a refund cannot be built without it.
  const payload = { ...envelope.payload, clientRefundId: newId };
  const another = { envelope: { ...envelope, id: newId, payload }, wire: await buildWire(payload) };
  breakList(() => Response.json({ code: noRoute[1], message: 'No route.' }, { status: noRoute[0] }));
  const { outcome, calls: made } = await submit();
  expect(outcome).toEqual({ kind: 'unknown', reason: 'refund_route_missing' });
  expect(refundRouteMissing(outcome)).toBe(true);
  expect(made).toEqual([refundsRead]);
  expect(await record()).toEqual(before);
  expect(before.status).toBe('pending');
  await expect(submit(another)).rejects.toBeInstanceOf(RefundAnswerPendingError);
  expect(calls).toEqual([]);
  expect(posts).toHaveLength(1);
  breakList();
  expect(await submit()).toMatchObject({ outcome: { kind: 'applied' }, calls: resend });
});

// The two ways a refund is sent again (#3417): its first send was refused, or the answer to it was lost.
const refusedFirst = ['refused', { refused: { 1: cannotCreate } }, [orderRead]] as const;
const lostFirst = ['lost', {}, [refundsRead, orderRead]] as const;

it('G1 a refused refund does not go again after another refund of the order was paid', async () => {
  const { submit, submitNew, record, posts, listed } = await setup({ refused: { 1: cannotCreate } });
  expect(await submitNew()).toMatchObject({ outcome: { kind: 'applied' }, calls: [post] });
  expect(await submit()).toEqual({ outcome: refundedSince, calls: [orderRead] });
  expect(posts.map(({ key }) => key)).toEqual([id, newId]);
  expect(listed()).toHaveLength(1);
  expect(await record()).toMatchObject(notSent);
});

it('G2 a refund whose answer was lost does not go again after the refund of another till, however often it is tried', async () => {
  const { submit, submitNew, record, posts, show } = await setup();
  await expect(submitNew()).rejects.toBeInstanceOf(RefundAnswerPendingError);
  show(refund91);
  expect(await submit()).toEqual({ outcome: refundedSince, calls: [refundsRead, orderRead] });
  expect(await record()).toMatchObject(notSent);
  expect(await submit()).toEqual({ outcome: refundedSince, calls: [orderRead] });
  expect(posts).toHaveLength(1);
  expect(await record()).toMatchObject(notSent);
});

it.each([refusedFirst, lostFirst])('G3 a refund of another item and amount stops it too (first send %s)', async (_, options, reads) => {
  const { submit, record, posts, show } = await setup(options);
  show(otherItem);
  expect(await submit()).toEqual({ outcome: refundedSince, calls: reads });
  expect(posts).toHaveLength(1);
  expect(await record()).toMatchObject(notSent);
});

it.each<[string, (order: object) => Response]>([
  ['the network is down', () => { throw Error('Connection lost'); }],
  ['the store answers 500', () => Response.json({ code: 'internal' }, { status: 500 })],
  ['the order is not listed', () => Response.json([])],
  ['the order has no refund list', order => Response.json([{ ...order, refunds: undefined }])],
])('G4 a refused refund waits while %s, then goes with the same key and body', async (_, answer) => {
  const { submit, record, posts, order, breakOrder } = await setup({ refused: { 1: cannotCreate } });
  const before = await record();
  breakOrder(() => answer(order()));
  expect(await submit()).toEqual({ outcome: { kind: 'unknown', reason: 'order_unread' }, calls: [orderRead] });
  expect(posts).toHaveLength(1);
  expect(await record()).toEqual(before);
  breakOrder();
  expect(await submit()).toMatchObject({ outcome: { kind: 'applied' }, calls: [orderRead, post] });
  expect(posts).toEqual([posts[0], posts[0]]);
  expect((await record()).status).toBe('applied');
});

it('G5 a refused refund waits for a sign-in when the order read answers 401', async () => {
  const { submit, record, posts, breakOrder } = await setup({ refused: { 1: cannotCreate } });
  const before = await record();
  breakOrder(() => Response.json({ code: 'woocommerce_rest_cannot_view' }, { status: 401 }));
  expect(await submit()).toEqual({ outcome: { kind: 'unauthorized' }, calls: [orderRead] });
  expect(posts).toHaveLength(1);
  expect(await record()).toEqual(before);
});

it.each([refusedFirst, lostFirst])('G6 a refund from before this one was built does not stop it (first send %s)', async (_, options, reads) => {
  const { wire, submit, record, posts } = await setup({ ...options, known: [refund91] });
  expect(wire).toMatchObject({ knownRefundIds: ['91'] });
  expect(await submit()).toMatchObject({ outcome: { kind: 'applied' }, calls: [...reads, post] });
  expect(posts).toEqual([posts[0], posts[0]]);
  expect((await record()).status).toBe('applied');
});

it.each([refusedFirst, lostFirst])('G7 a further refund stops it beside one from before (first send %s)', async (_, options, reads) => {
  const { submit, record, posts, show } = await setup({ ...options, known: [refund91] });
  show(refund91, refund93);
  expect(await submit()).toEqual({ outcome: refundedSince, calls: reads });
  expect(posts).toHaveLength(1);
  expect(await record()).toMatchObject(notSent);
});
