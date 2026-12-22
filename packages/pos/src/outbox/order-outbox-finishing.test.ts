// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { createOrderOutbox, type OrderOutbox, type OrderOutboxOptions } from './order-outbox';

const epoch = Date.parse('2026-12-21T10:00:00.000Z');
function order(i: number) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1200 });
  return finalizeOrder(builder.getSnapshot(), { recordId: uuidv7(), now: new Date(epoch + i * 1000) });
}
const first = order(1);
const unauthorized = { kind: 'unauthorized' } as const;
const retry = { kind: 'retry', reason: 'network' } as const;
const send = vi.fn<OrderOutboxOptions['transport']['send']>();
let db: RxDatabase;
let collection: RxCollection<PosOrder>;
let outbox: OrderOutbox;
let release: () => void;
const state = () => firstValueFrom(outbox.state$);

beforeEach(async () => {
  db = await createRxDatabase({ name: `orderfinishing${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  ({ pos_orders: collection } = await db.addCollections({ pos_orders: posOrderCollection() }));
  await collection.insert(first);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(epoch);
  release = () => {};
  send.mockReset().mockImplementation(async batch => ({ kind: 'results',
    results: batch.map(({ id }) => ({ id, status: 'applied', serverRefs: { orderId: '203', totalMinor: 1200 } })) }));
  outbox = createOrderOutbox({ collection, transport: { send }, deviceId: 'till', random: () => 0.5 });
});

afterEach(async () => {
  outbox.stop();
  release();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
});

async function twoFailures() {
  send.mockResolvedValueOnce(unauthorized).mockResolvedValueOnce(unauthorized);
  await outbox.flush();
  await outbox.flush();
  expect((await state()).authRequired).not.toBe(true);
}

async function holdFinalCount(parked = false) {
  if (parked) await twoFailures();
  send.mockResolvedValueOnce(parked ? unauthorized : retry);
  let armed = false;
  let reached = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const subscription = outbox.state$.subscribe(current => {
    if (parked ? current.authRequired : current.nextAttemptAt !== undefined) armed = true;
  });
  const count = collection.storageInstance.count.bind(collection.storageInstance);
  vi.spyOn(collection.storageInstance, 'count').mockImplementation(async query => {
    if (armed) { armed = false; reached = true; await gate; }
    return count(query);
  });
  outbox.start();
  await vi.advanceTimersByTimeAsync(0);
  subscription.unsubscribe();
  expect(reached).toBe(true);
  expect(send).toHaveBeenCalledTimes(parked ? 3 : 1);
  expect((await state()).nextAttemptAt).toBe(parked ? undefined : epoch + 1000);
}

it('Finishing F1 resends immediately when flushed as the third unauthorized parks the queue', async () => {
  await holdFinalCount(true);
  const late = outbox.flush();
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(4);
  await late;
});

it('Finishing F2 the late flush waits for the sale to be applied', async () => {
  await holdFinalCount(true);
  const late = outbox.flush();
  release();
  await late;
  const [stored] = await collection.storageInstance.findDocumentsById([first.id], false);
  expect(stored.syncStatus).toBe('applied');
});

it('Finishing F3 two late flushes retry once immediately', async () => {
  await holdFinalCount();
  const late = [outbox.flush(), outbox.flush()];
  release();
  await Promise.all(late);
  expect(send).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(send).toHaveBeenCalledTimes(2);
});

it('Finishing F4 restarting during the last count retries immediately', async () => {
  await holdFinalCount();
  outbox.stop();
  outbox.start();
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(2);
});

it.each(['flush then stop', 'stop then flush', 'stop then start then stop'])('Finishing F5 stays stopped after %s', async sequence => {
  await holdFinalCount();
  let late: Promise<void> | undefined;
  if (sequence === 'flush then stop') late = outbox.flush();
  outbox.stop();
  if (sequence === 'stop then flush') late = outbox.flush();
  if (sequence === 'stop then start then stop') { outbox.start(); outbox.stop(); }
  release();
  await late;
  await vi.advanceTimersByTimeAsync(600_000);
  expect(send).toHaveBeenCalledTimes(1);
  outbox.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(2);
});

it('Finishing F6 inserting during the last count respects the retry timer', async () => {
  await holdFinalCount();
  await collection.insert(order(2));
  release();
  await vi.advanceTimersByTimeAsync(999);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
});

it('Finishing F7 a flush during send shares the promise and respects the retry timer', async () => {
  const gate = new Promise<void>(resolve => { release = resolve; });
  send.mockImplementationOnce(async () => { await gate; return retry; });
  const run = outbox.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(1);
  expect(outbox.flush()).toBe(run);
  release();
  await run;
  await vi.advanceTimersByTimeAsync(999);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
});

it('Finishing C1 an unauthorized answer after stop leaves the count at two', async () => {
  await twoFailures();
  send.mockImplementationOnce(async () => { outbox.stop(); return unauthorized; });
  await outbox.flush();
  expect(send).toHaveBeenCalledTimes(3);
  expect((await state()).authRequired).not.toBe(true);
  expect((await state()).nextAttemptAt).toBeUndefined();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(send).toHaveBeenCalledTimes(3);
  send.mockResolvedValueOnce(unauthorized);
  outbox.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(4);
  expect((await state()).authRequired).toBe(true);
});

it('Finishing C2 an unauthorized answer after a restart during send counts', async () => {
  await twoFailures();
  send.mockImplementationOnce(async () => { outbox.stop(); outbox.start(); return unauthorized; });
  await outbox.flush();
  expect(send).toHaveBeenCalledTimes(3);
  expect((await state()).authRequired).toBe(true);
});
