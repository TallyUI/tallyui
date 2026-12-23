// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder, posOrderCollection, UPDATE_UNSENDABLE, UPDATE_UNSENDABLE_MESSAGE, uuidv7, type PosOrder } from '../pos-order';
import { createBackendNotFound } from './backend-not-found';
import { createOrderOutbox, type OrderOutbox, type OrderOutboxOptions } from './order-outbox';
import type { OutboxState } from './types';

type Route = NonNullable<OrderOutboxOptions['orderPay']>;
type Send = OrderOutboxOptions['transport']['send'];
const epoch = Date.parse('2026-12-23T10:00:00.000Z');
function order(i: number): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1200 });
  return finalizeOrder(builder.getSnapshot(), { recordId: uuidv7(), now: new Date(epoch + i * 1000) });
}
/** A later sale of store order 77, which goes out as an update. */
function update(i: number): PosOrder {
  const sale = order(i);
  return { ...sale, storeOrderId: '77', baseRevision: `sha256:${String(i).repeat(64)}`, taxByRate: [],
    display: { currency: 'EUR', exponent: 2, taxInclusive: false, subtotalMinor: 1200, discountMinor: 0, taxMinor: 0,
      totalMinor: 1200, orderDiscountMinor: 0, lines: [{ lineId: sale.lines[0].id, amountMinor: 1200, discounts: [] }] },
    lines: [{ ...sale.lines[0], storeLineId: '11' }], payments: [{ ...sale.payments[0], storePaymentId: '21' }] };
}
const settledAnswer = { status: 'applied', serverRefs: { orderId: '203', totalMinor: 1200 } } as const;
const retry = { kind: 'retry', reason: 'network' } as const;
const accepted: Send = async batch => ({ kind: 'results', results: batch.map(({ id }) => ({ id, ...settledAnswer })) });
let db: RxDatabase;
let collection: RxCollection<PosOrder>;
let outbox: OrderOutbox;
let releases: Array<() => void>;

function gate() {
  let release = () => {};
  const opened = new Promise<void>(resolve => { release = resolve; });
  releases.push(release);
  return { opened, release };
}
/** Lets everything that needs no timer finish. */
const idle = () => vi.advanceTimersByTimeAsync(0);
const stored = async ({ id }: PosOrder) => (await collection.storageInstance.findDocumentsById([id], false))[0];

function setup(overrides: Partial<OrderOutboxOptions> = {}) {
  const send = vi.fn<Send>(accepted);
  outbox = createOrderOutbox({ collection, transport: { send }, deviceId: 'till', random: () => 0.5, ...overrides });
  let runs = 0;
  let sending = false;
  outbox.state$.subscribe(state => {
    if (state.sending && !sending) runs++;
    sending = state.sending;
  });
  return { send, sent: () => send.mock.calls.flatMap(([batch]) => batch.map(({ id }) => id)), runs: () => runs };
}
/** Sends that wait for `release`, and the most that were open at once. */
function holdSends(send: ReturnType<typeof setup>['send']) {
  const { opened, release } = gate();
  let open = 0;
  let most = 0;
  send.mockImplementation(async (...args) => {
    most = Math.max(most, ++open);
    await opened;
    open--;
    return accepted(...args);
  });
  return { release, most: () => most };
}
/** A pushed sale to settle, and two updates of one store order: the first cannot be sent, the second waits behind it. */
async function heldUpdates() {
  const pushed = order(1);
  const head: PosOrder = { ...update(2), error: { code: UPDATE_UNSENDABLE, message: UPDATE_UNSENDABLE_MESSAGE } };
  const behind = update(3);
  await collection.bulkInsert([pushed, head, behind]);
  const settlePushed = vi.fn<Route['settlePushed']>().mockResolvedValue(settledAnswer);
  const orderPay: Route = { pushedRecordIds: async () => [pushed.id], settlePushed, pushedSettled: async () => {}, attach: () => () => {} };
  const { send, sent } = setup({ orderPay });
  await idle();
  const expectSent = async () => {
    await idle();
    expect(sent()).toEqual([head.commandId, behind.commandId]);
    for (const sale of [pushed, head, behind]) expect((await stored(sale)).syncStatus).toBe('applied');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(sent()).toHaveLength(2);
  };
  return { head, settlePushed, send, expectSent };
}

beforeEach(async () => {
  db = await createRxDatabase({ name: `orderrunedges${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  ({ pos_orders: collection } = await db.addCollections({ pos_orders: posOrderCollection() }));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(epoch);
  releases = [];
});

afterEach(async () => {
  outbox.stop();
  releases.forEach(release => release());
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
});

it.each([
  { row: 'E1', begin: () => void outbox.flush() },
  { row: 'E3', begin: () => outbox.start() },
])('Run edges $row an update requeued while a pushed sale settles is sent, with the one behind it', async ({ begin }) => {
  const { head, settlePushed, send, expectSent } = await heldUpdates();
  const { opened, release } = gate();
  settlePushed.mockImplementationOnce(async () => { await opened; return settledAnswer; });
  begin();
  await idle();
  expect(settlePushed).toHaveBeenCalledTimes(1);
  expect(await outbox.requeue([head.id])).toBe(1);
  expect(send).not.toHaveBeenCalled();
  release();
  await expectSent();
});

it('Run edges E2 an update requeued between the hold list and the sending state is sent, with the one behind it', async () => {
  const { head, settlePushed, expectSent } = await heldUpdates();
  const { opened, release } = gate();
  // The run's first count comes after it read the hold list and before it publishes `sending: true`.
  const count = collection.storageInstance.count.bind(collection.storageInstance);
  const counted = vi.spyOn(collection.storageInstance, 'count').mockImplementationOnce(async query => { await opened; return count(query); });
  const states: OutboxState[] = [];
  outbox.state$.subscribe(state => states.push(state));
  void outbox.flush();
  await idle();
  expect(counted).toHaveBeenCalledTimes(1);
  expect(await outbox.requeue([head.id])).toBe(1);
  expect(states.some(({ sending }) => sending)).toBe(false);
  expect(settlePushed).not.toHaveBeenCalled();
  release();
  await expectSent();
});

it('Run edges E5 a flush from the backendMissing change shares the run that a flush after stop starts', async () => {
  const sale = order(1);
  await collection.insert(sale);
  const backendNotFound = createBackendNotFound();
  const { send, sent, runs } = setup({ backendNotFound });
  await idle();
  const { release, most } = holdSends(send);
  outbox.stop();
  for (let i = 0; i < 3; i++) backendNotFound.record({ kind: 'retry', reason: 'status_404' }, epoch);
  let missing: OutboxState['backendMissing'];
  let nested = 0;
  outbox.state$.subscribe(({ backendMissing }) => {
    if (backendMissing === missing) return;
    missing = backendMissing;
    nested++;
    void outbox.flush();
  });
  void outbox.flush();
  expect(nested).toBe(1);
  await idle();
  release();
  await idle();
  expect(sent()).toEqual([sale.commandId]);
  expect(most()).toBe(1);
  expect(runs()).toBe(1);
  expect((await stored(sale)).syncStatus).toBe('applied');
});

it('Run edges E6 a flush from orderPay.attach shares the run that a flush after stop starts', async () => {
  const sale = order(1);
  await collection.insert(sale);
  let nested = 0;
  let armed = false;
  const orderPay: Route = { pushedRecordIds: async () => [], settlePushed: async () => settledAnswer, pushedSettled: async () => {},
    attach: () => {
      if (armed) { armed = false; nested++; void outbox.flush(); }
      return () => {};
    } };
  const { send, sent, runs } = setup({ orderPay });
  await idle();
  const { release, most } = holdSends(send);
  outbox.stop();
  armed = true;
  void outbox.flush();
  expect(nested).toBe(1);
  await idle();
  release();
  await idle();
  expect(sent()).toEqual([sale.commandId]);
  expect(most()).toBe(1);
  expect(runs()).toBe(1);
});

it.each([
  { row: 'E7', carries: 'nextAttemptAt', when: (state: OutboxState) => state.nextAttemptAt !== undefined },
  { row: 'E8', carries: 'only lastRetryReason', when: (state: OutboxState) => state.lastRetryReason !== undefined && state.nextAttemptAt === undefined },
])('Run edges $row a restart on the emission that carries $carries sends the sale again', async ({ when }) => {
  const sale = order(1);
  await collection.insert(sale);
  const { send, sent } = setup();
  await idle();
  send.mockResolvedValueOnce(retry);
  let restarts = 0;
  outbox.state$.subscribe(state => {
    if (restarts || !when(state)) return;
    restarts++;
    outbox.stop();
    outbox.start();
  });
  void outbox.flush();
  await idle();
  expect(restarts).toBe(1);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(sent()).toEqual([sale.commandId, sale.commandId]);
  expect((await stored(sale)).syncStatus).toBe('applied');
});

it('Run edges E7 a restart after the stopped run skipped a pushed sale settles that sale', async () => {
  const [first, skipped] = [order(1), order(2)];
  await collection.bulkInsert([first, skipped]);
  const settlePushed = vi.fn<Route['settlePushed']>().mockResolvedValue(settledAnswer);
  setup({ orderPay: { pushedRecordIds: async () => [first.id, skipped.id], settlePushed, pushedSettled: async () => {}, attach: () => () => {} } });
  await idle();
  settlePushed.mockImplementationOnce(async () => { outbox.stop(); return settledAnswer; });
  // The read of the settled sales comes after the stopped run left its settle loop.
  let restarts = 0;
  const query = collection.storageInstance.query.bind(collection.storageInstance);
  vi.spyOn(collection.storageInstance, 'query').mockImplementation(async prepared => {
    if (!restarts && JSON.stringify(prepared.query.selector).includes('"$ne":"pending"')) { restarts++; outbox.start(); }
    return query(prepared);
  });
  void outbox.flush();
  await idle();
  expect(restarts).toBe(1);
  expect(settlePushed.mock.calls.map(([sale]) => sale.id)).toEqual([first.id, skipped.id]);
  expect((await stored(skipped)).syncStatus).toBe('applied');
});

it('Run edges E9 a flush during the run of a stopped outbox does not attach; the next start attaches once', async () => {
  await collection.insert(order(1));
  const detach = vi.fn();
  const attach = vi.fn(() => detach);
  const { send } = setup({ orderPay: { pushedRecordIds: async () => [], settlePushed: async () => settledAnswer, pushedSettled: async () => {}, attach } });
  await idle();
  const { release } = holdSends(send);
  void outbox.flush();
  await idle();
  expect(send).toHaveBeenCalledTimes(1);
  outbox.stop();
  void outbox.flush();
  expect(attach).toHaveBeenCalledTimes(1);
  release();
  await idle();
  expect(attach).toHaveBeenCalledTimes(1);
  expect(detach).toHaveBeenCalledTimes(1);
  outbox.start();
  await idle();
  expect(attach).toHaveBeenCalledTimes(2);
  expect(detach).toHaveBeenCalledTimes(1);
});

it('Run edges E10 starting twice during a run that sends everything adds no run', async () => {
  const sale = order(1);
  await collection.insert(sale);
  const { send, sent, runs } = setup();
  await idle();
  const { release } = holdSends(send);
  void outbox.flush();
  await idle();
  outbox.start();
  outbox.start();
  release();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(sent()).toEqual([sale.commandId]);
  expect(runs()).toBe(1);
});
