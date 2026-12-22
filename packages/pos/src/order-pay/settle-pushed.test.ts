// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { ConnectorUnauthorizedError, type RefusedOrderSettlement, type SettleOutcome } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { createOrderOutbox, type OrderOutboxOptions } from '../outbox/order-outbox';
import { addPosOrderCollection, finalizeOrder, uuidv7 } from '../pos-order';
import { addOrderPayJournalCollection, createOrderPayStore, createPushedSettler, type OrderPayJournalEntry, type OrderPayLink } from './index';

const context = { connectorId: 'shop', baseUrl: 'https://shop.test', headers: {} };
const cart = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
cart.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
cart.addPayment({ method: 'cash', amountMinor: 1200 });
const order = finalizeOrder(cart.getSnapshot(), { recordId: uuidv7() });
const saleId = order.saleId!;
const link: OrderPayLink = { state: 'pushed', recordId: order.id, pushId: uuidv7(), at: order.createdAt, currency: 'EUR',
  storeOrderId: '203', displayId: '#804', totalMinor: 1200 };
const entry: OrderPayJournalEntry = { saleId, storeOrderId: '203', attemptId: uuidv7(), state: 'open', currency: 'EUR',
  readTotalMinor: 1200, drawerMethodIds: [], openedAt: order.createdAt, updatedAt: order.createdAt };
const cash = { id: uuidv7(), method: 'cash', methodId: 'notes', amountMinor: 700, tenderedMinor: 1000 } as const;
const card = { id: uuidv7(), method: 'external', amountMinor: 500 } as const;
const split = { ...order, payments: [{ ...cash, changeMinor: 300 }, { ...card, tenderedMinor: 500, reference: 'card' }] };
const changed = { kind: 'changed', status: 'processing', capturedMinor: 1200 } as const;
const done = { kind: 'done', status: 'completed' } as const;
const paidMessage = 'The store order #804 was also paid at the store. The customer has paid twice.';

function setup() {
  const pay = vi.fn<NonNullable<RefusedOrderSettlement['pay']>>().mockResolvedValue({ outcome: done, recorded: [cash.id, card.id] });
  const links = { get: vi.fn<() => Promise<OrderPayLink | undefined>>().mockResolvedValue(link),
    all: vi.fn(), pushedRecordIds: vi.fn().mockResolvedValue([order.id]) };
  const journal = { get: vi.fn<() => Promise<OrderPayJournalEntry | undefined>>().mockResolvedValue(undefined) };
  const linkWriter = { put: vi.fn(), clear: vi.fn().mockResolvedValue(true) };
  const deps = { context, links, journal, linkWriter, settle: { pay } };
  return { deps, pay, route: createPushedSettler(deps) };
}

it("records the till's legs on the pushed store order", async () => {
  const { route, pay, deps } = setup();
  const row = { ...split, payments: [split.payments[0], { ...card, id: uuidv7(), amountMinor: 0, paidBackMinor: 50 }, split.payments[1]] };
  expect(await route.settlePushed(row)).toStrictEqual({ status: 'applied', serverRefs: { orderId: '203', displayId: '#804', totalMinor: 1200 } });
  expect(deps.links.get).toHaveBeenCalledWith(saleId);
  expect(deps.journal.get).toHaveBeenCalledWith(saleId);
  const request = { storeOrderId: '203', clientOrderId: order.id, attemptId: order.commandId, currency: 'EUR', payments: [cash, card], waitForGateway: true };
  expect(pay.mock.calls).toStrictEqual([[context, request]]);
  deps.links.get.mockResolvedValue({ ...link, displayId: undefined });
  expect(await route.settlePushed(row)).toEqual({ status: 'applied', serverRefs: { orderId: '203', displayId: '203', totalMinor: 1200 } });
  expect(pay.mock.calls[1]).toStrictEqual([context, request]);
});

const numbers = [['#804', '#804'], [undefined, '203']] as const;

it.each([
  [undefined, 'payment_in_motion'],
  [undefined, 'wcpos_payment_locked'],
  [undefined, 'timeout'],
  [{ code: 'network' }, 'network'],
  [{ cause: { code: 'ENOTFOUND' } }, 'network'],
  [new Error('boom'), 'order_pay_pushed'],
  [new ConnectorUnauthorizedError('HTTP 401', 401), 'unauthorized'],
] as const)('only a store read rejects a pushed row', async (error, reason) => {
  for (const [displayId, expected] of numbers) {
    const { route, pay, deps } = setup();
    deps.links.get.mockResolvedValueOnce({ ...link, displayId });
    if (error) pay.mockRejectedValueOnce(error);
    else pay.mockResolvedValueOnce({ outcome: { kind: 'retry', reason }, recorded: [] });
    expect(await route.settlePushed(order)).toStrictEqual({ status: 'retry', reason, displayId: expected,
      ...(reason === 'order_pay_pushed' ? { local: true } : {}) });
    expect(pay).toHaveBeenCalledTimes(1);
  }
});

it.each([
  ['P1', { signIn: true }, 'unauthorized'],
  ['P2', {}, 'rest_forbidden'],
] as const)('settlePushed %s retries a refusal with %o as %s', async (_row, flag, reason) => {
  for (const [displayId, expected] of numbers) {
    const { route, pay, deps } = setup();
    deps.links.get.mockResolvedValueOnce({ ...link, displayId });
    pay.mockResolvedValueOnce({ outcome: { kind: 'refused', code: 'rest_forbidden', message: 'No', ...flag }, recorded: [] });
    expect(await route.settlePushed(order)).toStrictEqual({ status: 'retry', reason, displayId: expected });
  }
});

// A21 to A24 in order-outbox-sign-in.test.ts run the ones that stay forbidden through this settler and the outbox.
it.each<[SettleOutcome, object]>([
  [{ kind: 'refused', code: 'jwt_auth_invalid_token', message: 'No', forbidden: true }, { status: 'retry', reason: 'jwt_auth_invalid_token', displayId: '#804', forbidden: true }],
  [{ kind: 'retry', reason: 'some_waf_block', forbidden: true }, { status: 'retry', reason: 'some_waf_block', displayId: '#804', forbidden: true }],
  [{ kind: 'refused', code: 'rest_forbidden', message: 'No', signIn: true, forbidden: true }, { status: 'retry', reason: 'unauthorized', displayId: '#804' }],
  [{ kind: 'refused', code: 'payment_refused', message: 'No', forbidden: true }, { status: 'rejected', forbidden: true,
    error: { code: 'store_refused', message: 'No', data: { orderId: '203', displayId: '#804', recorded: 0 } } }],
])('settlePushed says when the store answered 403: %o', async (outcome, expected) => {
  const { route, pay } = setup();
  pay.mockResolvedValueOnce({ outcome, recorded: [] });
  expect(await route.settlePushed(order)).toStrictEqual(expected);
});

it.each([
  'status_403', 'wcpos_amount_exceeds_balance', 'ledger_unreadable', 'order_mismatch', 'read_accepted', 'status_410',
])('only a store read rejects a pushed row: %s waits', async code => {
  for (const [displayId, expected] of numbers) {
    const { route, pay, deps } = setup();
    deps.links.get.mockResolvedValueOnce({ ...link, displayId });
    pay.mockResolvedValueOnce({ outcome: { kind: 'refused', code, message: 'No' }, recorded: [] });
    expect(await route.settlePushed(order)).toStrictEqual({ status: 'retry', reason: code, displayId: expected });
  }
});

it.each<[SettleOutcome, string, string]>([
  [changed, 'store_order_changed', 'The store order #804 changed at the store (processing). Check it before you settle this sale.'],
  [{ ...changed, paid: true }, 'store_order_paid', paidMessage],
  [{ kind: 'refused', code: 'payment_refused', message: 'Payment refused' }, 'store_refused', 'Payment refused'],
  [{ kind: 'refused', code: 'currency_mismatch', message: 'Another currency' }, 'store_refused', 'Another currency'],
  [{ kind: 'gone' }, 'store_order_gone', 'The store order #804 is not on the store any more.'],
])('a store order that changed rejects the row', async (outcome, code, message) => {
  const { route, pay } = setup();
  pay.mockResolvedValueOnce({ outcome, recorded: [] });
  expect(await route.settlePushed(order)).toStrictEqual({ status: 'rejected', error: {
    code, message, data: { orderId: '203', displayId: '#804', recorded: 0 } } });
});

it.each<[string[], number]>([[[cash.id], 1], [[card.id], 0], [[cash.id, card.id], 2]])(
  "says how many of the till's legs the store holds", async (ids, recorded) => {
    const { route, pay } = setup();
    pay.mockResolvedValueOnce({ outcome: changed, recorded: ids });
    expect(await route.settlePushed(split)).toMatchObject({ status: 'rejected', error: { data: { recorded } } });
  });

it.each<[string, OrderPayLink | undefined]>([
  ['absent', undefined], ['pushing', { ...link, state: 'pushing' }], ['cancelling', { ...link, state: 'cancelling' }],
  ['voiding', { ...link, state: 'voiding' }], ['another record', { ...link, recordId: uuidv7() }],
  ['no order id', { ...link, storeOrderId: undefined }], ['no total', { ...link, totalMinor: undefined }],
  ['only order id', { ...link, displayId: undefined, totalMinor: undefined }],
  ['neither number', { ...link, displayId: undefined, storeOrderId: undefined }],
  ['no sale id', link], ['read failed', undefined],
])("pays only onto the sale's own pushed order", async (which, found) => {
  const { deps, route, pay } = setup();
  if (which === 'read failed') deps.links.get.mockRejectedValueOnce(new Error('disk'));
  else deps.links.get.mockResolvedValueOnce(found);
  const displayId = which === 'no sale id' || which === 'another record' ? undefined : found?.displayId ?? found?.storeOrderId;
  expect(await route.settlePushed(which === 'no sale id' ? { ...order, saleId: undefined } : order))
    .toStrictEqual({ status: 'retry', reason: which === 'read failed' ? 'order_pay_links' : 'order_pay_link',
      local: true, ...(displayId === undefined ? {} : { displayId }) });
  expect(deps.journal.get).not.toHaveBeenCalled();
  expect(pay).not.toHaveBeenCalled();
});

it.each(['open', 'check_order', 'paid', 'not_paid', 'released', 'failed'] as const)(
  'never pays an order whose page was opened', async state => {
    const { deps, route, pay } = setup();
    for (const [displayId, expected] of numbers) {
      deps.links.get.mockResolvedValueOnce({ ...link, displayId });
      if (state === 'failed') deps.journal.get.mockRejectedValueOnce(new Error('disk'));
      else deps.journal.get.mockResolvedValueOnce({ ...entry, state });
      expect(await route.settlePushed(order)).toStrictEqual({ status: 'retry', local: true, displayId: expected,
        reason: state === 'failed' ? 'order_pay_links' : 'order_pay_attempt' });
    }
    expect(pay).not.toHaveBeenCalled();
    deps.journal.get.mockResolvedValueOnce({ ...entry, storeOrderId: '204' });
    expect(await route.settlePushed(order)).toMatchObject({ status: 'applied' });
    expect(pay).toHaveBeenCalledTimes(1);
  });

it.each(numbers)('waits when the connector cannot pay', async (displayId, expected) => {
  const { deps } = setup();
  deps.links.get.mockResolvedValueOnce({ ...link, displayId });
  const route = createPushedSettler({ ...deps, settle: {} });
  expect(await route.settlePushed(order)).toStrictEqual({ status: 'retry', reason: 'unsupported', local: true, displayId: expected });
});

it('clears the link it settled', async () => {
  const { route, deps, pay } = setup();
  await route.pushedSettled(order);
  await route.pushedSettled({ ...order, saleId: undefined });
  expect(deps.linkWriter.clear.mock.calls).toEqual([[saleId, order.id]]);
  expect(deps.linkWriter.put).not.toHaveBeenCalled();
  expect(pay).not.toHaveBeenCalled();
});

it("a store payment after the till's tender leaves one order and says it was paid twice", async () => {
  const db = await createRxDatabase({ name: `paid${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const collection = await addPosOrderCollection(db);
    const journal = createOrderPayStore(await addOrderPayJournalCollection(db));
    await journal.linkWriter.put(saleId, { ...link, state: 'pushing' });
    await journal.linkWriter.put(saleId, link);
    const store = new Map([[order.id, { id: '203', paid: false }]]);
    await collection.insert(order);
    store.get(order.id)!.paid = true;
    const pay = vi.fn<NonNullable<RefusedOrderSettlement['pay']>>(async (_, request) => {
      const current = store.get(request.clientOrderId);
      if (current?.id !== request.storeOrderId || !current.paid) throw new Error('Expected the paid store order');
      return { outcome: { ...changed, paid: true }, recorded: [] };
    });
    const send = vi.fn<OrderOutboxOptions['transport']['send']>(async batch => {
      for (const command of batch) if (command.type === 'order.create') {
        store.set(command.payload.clientOrderId, { id: '204', paid: true });
      }
      return { kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) };
    });
    const orderPay = createPushedSettler({ ...journal, context, settle: { pay } });
    const outbox = createOrderOutbox({ collection, orderPay, transport: { send }, deviceId: 'till' });
    const states: string[] = [];
    const subscription = collection.$.subscribe(event => states.push(event.documentData.syncStatus));
    try {
      await outbox.flush();
      await outbox.flush();
      expect(pay).toHaveBeenCalledTimes(1);
      expect((await collection.findOne(order.id).exec())?.toJSON()).toMatchObject({ syncStatus: 'rejected',
        error: { code: 'store_order_paid', message: paidMessage, data: { recorded: 0, orderId: '203' } } });
      expect(states).not.toContain('applied');
      expect(send).not.toHaveBeenCalled();
      expect([...store]).toEqual([[order.id, { id: '203', paid: true }]]);
      expect(await journal.links.get(saleId)).toBeUndefined();
    } finally { subscription.unsubscribe(); outbox.stop(); }
  } finally { await db.remove(); }
});

it('a refusal that is not about the order keeps the sale and its link', async () => {
  const db = await createRxDatabase({ name: `retry${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const collection = await addPosOrderCollection(db);
    const journal = createOrderPayStore(await addOrderPayJournalCollection(db));
    await journal.linkWriter.put(saleId, { ...link, state: 'pushing' });
    await journal.linkWriter.put(saleId, link);
    await collection.insert(order);
    const pay = vi.fn<NonNullable<RefusedOrderSettlement['pay']>>()
      .mockResolvedValueOnce({ outcome: { kind: 'refused', code: 'status_403', message: 'No' }, recorded: [] })
      .mockResolvedValueOnce({ outcome: done, recorded: [order.payments[0].id] });
    const send = vi.fn<OrderOutboxOptions['transport']['send']>();
    const orderPay = createPushedSettler({ ...journal, context, settle: { pay } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const outbox = createOrderOutbox({ collection, orderPay, transport: { send }, deviceId: 'till', random: () => 0.5 });
    try {
      await outbox.flush();
      expect((await collection.findOne(order.id).exec())?.syncStatus).toBe('pending');
      expect(await journal.links.get(saleId)).toMatchObject({ state: 'pushed', recordId: order.id });
      expect(send).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      expect((await collection.findOne(order.id).exec())?.syncStatus).toBe('applied');
      expect(await journal.links.get(saleId)).toBeUndefined();
      expect(pay).toHaveBeenCalledTimes(2);
      expect(pay.mock.calls[1]).toStrictEqual(pay.mock.calls[0]);
      expect(send).not.toHaveBeenCalled();
    } finally { outbox.stop(); }
  } finally { vi.useRealTimers(); await db.remove(); }
});

it('says whether an outbox carries the route', async () => {
  const db = await createRxDatabase({ name: `route${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const { route } = setup();
    const options = { collection: await addPosOrderCollection(db), orderPay: route, transport: { send: vi.fn() }, deviceId: 'till' };
    expect(route.attached()).toBe(false);
    const first = createOrderOutbox(options);
    expect(route.attached()).toBe(true);
    first.stop();
    expect(route.attached()).toBe(false);
    first.start();
    expect(route.attached()).toBe(true);
    await first.flush();
    first.stop();
    expect(route.attached()).toBe(false);
    await first.flush();
    expect(route.attached()).toBe(true);
    const second = createOrderOutbox(options);
    const release = route.attach();
    release(); release();
    first.stop();
    expect(route.attached()).toBe(true);
    await second.flush();
    second.stop();
    expect(route.attached()).toBe(false);
  } finally { await db.remove(); }
});
