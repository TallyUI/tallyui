// @vitest-environment node
import { assert, expect, it, onTestFinished } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createWooRefundTransport, wooRefundToStore } from '@tallyui/connector-woocommerce';
import type { OrderRefundEnvelope } from '@tallyui/core';
import {
  addPosOrderCollection, addPosRefundCollection, applyOrderPayRecord, closeSession, ensureRegister,
  openSession, submitOrderRefund, writeClosure,
} from '@tallyui/pos';
import { closureSchema, registerSessionCreator } from '@tallyui/pos/register/schemas';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const id = '019965af-0000-7000-8000-000000000003';
const createdAt = '2026-12-22T10:00:00Z';
const name = 'Store title';
const refundOnly = { sales_minor: 0, refunds_minor: 1200 };
const saleAndRefund = { sales_minor: 1200, refunds_minor: 1200 };

it.each([
  ['C1', 'stripe', 'original_method', 'absent', 10000, { 'external:stripe': { ...refundOnly, name } }],
  ['C2', 'stripe', 'cash', 'absent', 8800, { cash: refundOnly }],
  ['C3', 'cod', 'original_method', 'absent', 8800, { cash: refundOnly }],
  ['C4', 'cod', 'cash', 'absent', 8800, { cash: refundOnly }],
  ['C5', 'stripe', 'original_method', 'present', 10000, { 'external:stripe': { ...saleAndRefund, name } }],
  ['C6', 'cod', 'original_method', 'present', 10000, { cash: saleAndRefund }],
  ['C7', 'external', 'original_method', 'absent', 10000, { 'external:external': { ...refundOnly, name } }],
  ['C8', 'pos_card', 'original_method', 'absent', 10000, { external: refundOnly }],
] as const)('%s closes a WooCommerce %s refund to %s with the order %s', async (_row, method, destination, presence, cash, methods) => {
  await closeRefund({ method, destination, presence, cash, methods });
});

it('C9 closes a split whose cash part failed with only the card part down', async () => {
  await closeRefund({ method: 'pos_card', destination: 'original_method', presence: 'absent', cash: 10000, returnedMinor: 700,
    methods: { external: { sales_minor: 0, refunds_minor: 700 } }, payments: [
      { id: 'p1', method_id: 'pos_card', amount: '7.00', status: 'captured', capture_mode: 'manual', kind: 'external' },
      { id: 'p2', method_id: 'pos_cash', amount: '5.00', status: 'captured', capture_mode: 'manual', kind: 'cash' },
    ] });
});

it('C10 closes a stripe refund taken through a gateway like C1', async () => {
  await closeRefund({ method: 'stripe', destination: 'original_method', presence: 'absent', cash: 10000,
    methods: { 'external:stripe': { ...refundOnly, name } },
    payments: [{ id: 'p1', method_id: 'stripe', amount: '12.00', status: 'captured', capture_mode: 'gateway', kind: 'external' }] });
});

async function closeRefund({ method, destination, presence, cash, methods, returnedMinor = 1200, payments = [{
  id: 'p1', method_id: method, amount: '12.00', status: 'captured',
  capture_mode: method === 'pos_card' ? 'manual' : 'webview', kind: method === 'cod' ? 'cash' : 'external',
}] }: {
  method: string; destination: 'original_method' | 'cash'; presence: 'absent' | 'present'; cash: number; methods: object;
  returnedMinor?: number; payments?: { id: string; method_id: string; amount: string; status: string; capture_mode: string; kind: string }[];
}) {
  const db = await createRxDatabase({
    name: `woorefund${Math.random().toString(36).slice(2)}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
  });
  onTestFinished(async () => { await db.remove(); });
  const { register_sessions: sessions, closures } = await db.addCollections({
    register_sessions: registerSessionCreator(), closures: { schema: closureSchema },
  });
  const posOrders = await addPosOrderCollection(db);
  const refunds = await addPosRefundCollection(db);
  await ensureRegister(sessions, 'web');
  const { id: sessionId } = await openSession(sessions, {
    registerId: 'register', storeKey: 'store', expectedFloatMinor: 10000, countedFloatMinor: 10000,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 22 },
  });

  const drawer = method === 'cod';
  if (presence === 'present') {
    const applied = applyOrderPayRecord({
      id: 'page', saleId: 'page', currency: 'USD', createdAt, updatedAt: createdAt, sessionId,
      lines: [], payments: [], customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
      subtotalMinor: 1200, discountMinor: 0, taxMinor: 0, totalMinor: 1200, commandId: 'page', syncStatus: 'pending',
      serverRefs: { orderId: '11', totalMinor: 1200 },
    }, {
      attemptId: 'attempt', saleId: 'page', storeOrderId: '11', currency: 'USD', paidAt: createdAt,
      readTotalMinor: 1200, storeTotalMinor: 1200, paidMinor: 1200, drawerMinor: drawer ? 1200 : 0,
      payments: [{ id: 'p1', method, title: name, amountMinor: 1200, drawer }],
    }, { registerId: 'register', openSessionId: sessionId });
    assert(applied.kind === 'applied');
    await posOrders.insert(applied.order);
  }

  const envelope: OrderRefundEnvelope = {
    id, type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
    payload: {
      orderId: '11', clientRefundId: id, createdAt, registerId: 'register', sessionId,
      lines: [{ orderLineId: '41', quantity: 1, restock: false }], shippingMinor: 0, adjustmentMinor: 0,
      totalMinor: 1200, destination, reason: 'Damaged',
    },
  };
  const order = {
    id: 11, currency: 'USD', date_created_gmt: '2026-12-22T10:00:00', total: '12', total_tax: '0',
    discount_total: '0', discount_tax: '0', refunds: [], payment_method: method, payment_method_title: name,
    line_items: [{ id: 41, quantity: 1, subtotal: '12', subtotal_tax: '0', total: '12', total_tax: '0', taxes: [] }],
    meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments } }],
  };
  // Only the first payment is returned; a second one failed.
  const allocations = payments.map((payment, i) => ({ payment_id: payment.id, method_id: payment.method_id, amount: payment.amount,
    ...(i ? { status: 'failed', error: 'Declined' } : { status: 'succeeded', provider_ref: 'ref' }) }));
  const answer = {
    id: 90, amount: '12.00', order_id: 11,
    refund_result: { mode: 'api', destination, gateway_id: method, api_refund: destination === 'original_method', allocations },
  };
  const expected = [
    `GET ${baseUrl}/orders?include=11&per_page=1&dp=6`,
    `GET ${baseUrl}/refunds?parent=11&per_page=100&dp=6&page=1`,
    `POST ${baseUrl}/orders/11/refunds`,
  ];
  const calls: string[] = [];
  let sent: unknown;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const request = `${init?.method} ${url}`;
    const index = calls.push(request) - 1;
    if (request !== expected[index]) throw Error(`Unexpected request: ${request}`);
    if (index < 2) return Response.json(index === 0 ? [order] : []);
    sent = JSON.parse(String(init?.body));
    if (new Headers(init?.headers).get('X-WCPOS-Idempotency-Key') !== id) throw Error('Unexpected refund key');
    return Response.json(answer, { status: 201 });
  };
  const wire = await wooRefundToStore({ baseUrl, connectorId: 'woocommerce', headers: {}, fetch }, envelope.payload, { currency: 'USD' });
  const transport = createWooRefundTransport({ baseUrl, fetch, getHeaders: () => ({}) });
  await submitOrderRefund({ refunds, transport, envelope, wire });
  expect(calls).toEqual(expected);
  expect(sent).toEqual({
    amount: '12.00', reason: 'Damaged', refund_destination: destination, api_refund: destination === 'original_method', api_restock: false,
    line_items: [{ id: 41, quantity: 1, refund_total: '12.00', refund_tax: [] }],
    meta_data: [{ key: '_wcpos_session', value: sessionId }],
  });
  const record = (await refunds.findOne(id).exec(true)).toMutableJSON();
  expect(record).toMatchObject({ status: 'applied', sessionId, result: { totalMinor: returnedMinor } });
  if (method === 'external') expect(record.result?.byMethod).toEqual({ 'external:external': 1200 });

  const counted = cash + 250;
  const session = await closeSession(sessions, sessionId, { counted: { cash: counted } });
  const orders = (await posOrders.find().exec()).map(doc => doc.toMutableJSON());
  const z = await writeClosure({
    closures, register: sessions, storeKey: 'store', session, counted, otherTenders: {}, movements: [],
    orders, refundedOrders: orders, refunds: [record], currency: 'USD', softwareVersion: '1',
  });
  expect(z.expected.cash).toBe(cash);
  expect(z.variance.cash).toBe(250);
  expect(z.period_refunds_total_minor).toBe(returnedMinor);
  expect(z.breakdowns.payment_methods).toEqual(methods);
}
