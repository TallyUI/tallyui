// @vitest-environment node
import type { PaymentOutcome, PaymentOutcomeQuery } from '@tallyui/core';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { addPaymentOutcome } from '../pos-order/capture-state';
import { outboxLogger } from './logger';
import { createPaymentOutcomesAsker } from './payment-outcomes';

const now = Date.parse('2026-12-25T10:00:00.000Z'), at = new Date(now).toISOString();
const day = 86_400_000, interval = 900_000;
const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 800, currency: 'EUR' } });
builder.addPayment({ method: 'external', amountMinor: 800 });
const base = finalizeOrder(builder.getSnapshot());

function sale(id: string, age = 0): PosOrder {
  const createdAt = new Date(now - age).toISOString();
  return { ...base, id, commandId: id, createdAt, updatedAt: createdAt, syncStatus: 'applied',
    payments: [{ ...base.payments[0], id: 'card' }],
    serverRefs: { orderId: 'store-' + id, totalMinor: 800 },
    warnings: [{ code: 'payment_capture_uncertain', paymentIntentId: 'pi', clientPaymentId: 'card' }] };
}

const query = (id: string) => ({ orderId: 'store-' + id, clientOrderId: id, clientPaymentId: 'card' });
const captured = (id: string): PaymentOutcome => ({ clientOrderId: id, clientPaymentId: 'card', state: 'captured' });
const failed = (id: string, holdReleased: boolean): PaymentOutcome => ({ ...captured(id), state: 'failed', holdReleased });
const capturedRow = { paymentId: 'card', state: 'captured', at };

async function setup(...orders: PosOrder[]) {
  const db = await createRxDatabase<{ pos_orders: RxCollection<PosOrder> }>({ name: 'outcomes' + uuidv7().replaceAll('-', ''),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection() });
  const collection = db.pos_orders;
  if (orders.length) expect((await collection.bulkInsert(orders)).error).toEqual([]);
  const read = vi.fn(async (_payments: PaymentOutcomeQuery[]): Promise<PaymentOutcome[]> => []);
  const ask = vi.fn<() => typeof read | undefined>(() => read);
  const asker = createPaymentOutcomesAsker({ collection, ask, now: () => now });
  const stored = async (id = 'a') => (await collection.findOne(id).exec())!.toJSON();
  const start = async () => { asker.start(); await asker.askNow(); };
  onTestFinished(async () => {
    asker.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
    await db.remove();
  });
  return { ...asker, startOnly: asker.start, start, read, ask, collection, stored };
}

function clock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const timers = vi.spyOn(globalThis, 'setTimeout'), clears = vi.spyOn(globalThis, 'clearTimeout');
  return () => timers.mock.calls.filter(([, ms], i) => ms === interval
    && !clears.mock.calls.some(([timer]) => timer === timers.mock.results[i].value)).length;
}

it('R12: start asks all ages oldest first with both order ids and the payment id', async () => {
  const { read, start, stored } = await setup(sale('a'), sale('old', 30 * day));
  read.mockResolvedValue([captured('old')]);
  await start();
  expect(read.mock.calls).toEqual([[[query('old'), query('a')]]]);
  expect(await stored('old')).toMatchObject({ paymentOutcomes: [capturedRow], captureChangedAt: at, updatedAt: at });
});

it('R13: no timer until an open answer, one request after 15 minutes, then stop and restart', async () => {
  const { read, start, collection, stored } = await setup({ ...sale('a'), syncStatus: 'pending', warnings: [] });
  const timers = clock();
  await start();
  expect(timers()).toBe(0);
  read.mockResolvedValue([captured('a')]);
  await (await collection.findOne('a').exec())!.incrementalPatch({ syncStatus: 'applied', warnings: sale('a').warnings });
  expect(timers()).toBe(1);
  await vi.advanceTimersByTimeAsync(interval - 1);
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await vi.waitFor(async () => expect((await stored()).paymentOutcomes).toEqual([capturedRow]));
  expect(read).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledTimes(1);
  expect(timers()).toBe(1); // only the original timeout was ever set
  await collection.insert(sale('b'));
  expect(timers()).toBe(2);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenLastCalledWith([query('b')]);
});

it('R14: the timer respects seven days, askNow includes both sides of the boundary', async () => {
  const { read, start, askNow } = await setup(sale('young', 7 * day - 1), sale('old', 7 * day + 1));
  clock();
  await start();
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenNthCalledWith(2, [query('young')]);
  await askNow();
  expect(read).toHaveBeenNthCalledWith(3, [query('old'), query('young')]);
});

it.each([false, true])('R15: askNow joins start and repeats only a failed run (failure %s)', async fail => {
  const { read, start, askNow } = await setup(sale('a'));
  let finish!: () => void;
  read.mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = () => fail ? reject(new Error('offline')) : resolve([]);
  }));
  const starting = start();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  const joining = askNow();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(read).toHaveBeenCalledTimes(1);
  finish();
  await Promise.all([starting, joining]);
  expect(read).toHaveBeenCalledTimes(fail ? 2 : 1);
});

it.each([
  [[]], [[{ ...captured('a'), state: 'unknown' }]], [[{ ...captured('a'), state: 'failed' }]],
  [[{ ...captured('a'), clientPaymentId: 'other' }]], [[captured('a'), failed('a', true)]],
])('R16: ignore missing, unknown, malformed, unsolicited or conflicting answers %o', async answer => {
  const { start, read, stored } = await setup(sale('a'));
  const before = await stored();
  read.mockResolvedValue(answer as PaymentOutcome[]);
  await start();
  expect(read).toHaveBeenCalledTimes(1);
  expect(await stored()).toStrictEqual(before);
});

it('R17: failure with a hold is asked again, capture ends the asking', async () => {
  const { start, read, stored, askNow } = await setup(sale('a'));
  read.mockResolvedValueOnce([failed('a', false)]).mockResolvedValue([captured('a')]);
  await start();
  const row = { paymentId: 'card', state: 'failed', holdReleased: false, at };
  expect((await stored()).paymentOutcomes).toEqual([row]);
  await askNow();
  expect(read).toHaveBeenNthCalledWith(2, [query('a')]);
  expect((await stored()).paymentOutcomes).toEqual([row, capturedRow]);
  await askNow();
  expect(read).toHaveBeenCalledTimes(2);
});

it('R17: a released hold ends the asking', async () => {
  const { start, read, stored, askNow } = await setup(sale('a'));
  read.mockResolvedValue([failed('a', true)]);
  await start();
  await askNow();
  expect(read).toHaveBeenCalledTimes(1);
  expect((await stored()).paymentOutcomes).toEqual([{ paymentId: 'card', state: 'failed', holdReleased: true, at }]);
});

it('R18: 51 payments in serial batches, a failing second batch preserves the first', async () => {
  const sales = Array.from({ length: 51 }, (_, i) => sale(String(i), (51 - i) * 1000));
  const { read, start, stored, askNow } = await setup(...sales);
  const warning = vi.spyOn(outboxLogger, 'warn');
  let finish!: () => void;
  await start();
  read.mockClear();
  read.mockImplementationOnce(batch => new Promise(resolve => {
    finish = () => resolve(batch.map(payment => captured(payment.clientOrderId)));
  })).mockRejectedValueOnce(new Error('offline'));
  const run = askNow();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  expect(read.mock.calls[0][0]).toEqual(sales.slice(0, 50).map(order => query(order.id)));
  finish();
  await expect(run).resolves.toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenNthCalledWith(2, [query('50')]);
  expect(warning).toHaveBeenCalledTimes(1);
  for (const order of sales.slice(0, 50)) expect((await stored(order.id)).paymentOutcomes).toEqual([capturedRow]);
  expect((await stored('50')).paymentOutcomes).toBeUndefined();
});

it('R19: stop drops a late answer, clears the timer and stops listening', async () => {
  const { start, askNow, read, stored, stop, collection } = await setup(sale('a'));
  const timers = clock();
  await start();
  expect(timers()).toBe(1);
  const before = await stored();
  let finish!: () => void;
  read.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([captured('a')]); }));
  const run = askNow();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  stop();
  finish();
  await run;
  await collection.insert(sale('b'));
  expect(await stored()).toStrictEqual(before);
  expect(timers()).toBe(0);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledTimes(2);
});

it.each(['absent', 'throws'])('R20: an owed full read includes the older sale after the read was %s', async mode => {
  const { start, read, ask } = await setup(sale('old', 30 * day), sale('a'));
  clock();
  if (mode === 'absent') ask.mockReturnValue(undefined);
  else read.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
  await start();
  if (mode === 'absent') {
    await vi.advanceTimersByTimeAsync(interval);
    expect(read).not.toHaveBeenCalled();
    ask.mockReturnValue(read);
  }
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenLastCalledWith([query('old'), query('a')]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenLastCalledWith([query('a')]);
});

it('R21: a concurrent capture wins over a late failure', async () => {
  const { read, start, stored, collection } = await setup(sale('a'));
  read.mockImplementation(async () => {
    await (await collection.findOne('a').exec())!.incrementalModify(data => {
      addPaymentOutcome(data, captured('a'), at);
      return data;
    });
    return [failed('a', true)];
  });
  await start();
  expect((await stored()).paymentOutcomes).toEqual([capturedRow]);
});

it('R22: one whole read, two orders in one answer, later reads by id', async () => {
  const { start, askNow, read, stored, collection } = await setup(sale('a'), sale('b'));
  const reads = vi.spyOn(collection.storageInstance, 'query');
  read.mockResolvedValueOnce([]).mockResolvedValue([captured('b'), captured('a')]);
  await start();
  await askNow();
  expect((await stored('a')).paymentOutcomes).toEqual([capturedRow]);
  expect((await stored('b')).paymentOutcomes).toEqual([capturedRow]);
  expect(reads).toHaveBeenCalledTimes(1);
});

it.each([1, 2])('R31: %i askNow calls during a successful timed run share one full follow-up', async count => {
  const { start, askNow, read } = await setup(sale('a'), sale('old', 30 * day));
  clock();
  await start();
  let finish!: () => void;
  read.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]); }));
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenNthCalledWith(2, [query('a')]);
  const joining = Array.from({ length: count }, () => askNow());
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(2);
  finish();
  await Promise.all(joining);
  expect(read).toHaveBeenCalledTimes(3);
  expect(read).toHaveBeenLastCalledWith([query('old'), query('a')]);
});

it('R32: askNow joins a successful full run owed when the timer fires', async () => {
  const { start, askNow, ask, read } = await setup(sale('a'), sale('old', 30 * day));
  clock();
  ask.mockReturnValueOnce(undefined);
  await start();
  let finish!: () => void;
  read.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]); }));
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledWith([query('old'), query('a')]);
  const joining = askNow();
  finish();
  await joining;
  expect(read).toHaveBeenCalledTimes(1);
});

it('R33: askNow reads stored orders after the start read failed', async () => {
  const { startOnly, askNow, collection, read } = await setup(sale('a'), sale('old', 30 * day));
  clock();
  const warning = vi.spyOn(outboxLogger, 'warn');
  vi.spyOn(collection.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
  startOnly();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).not.toHaveBeenCalled();
  expect(warning).toHaveBeenCalledTimes(1);
  await askNow();
  expect(read.mock.calls).toEqual([[[query('old'), query('a')]]]);
});

it('R34: the timer retries the failed start read once and asks about all ages', async () => {
  const { startOnly, collection, read } = await setup(sale('a'), sale('old', 30 * day));
  const timers = clock();
  const reads = vi.spyOn(collection.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
  startOnly();
  await vi.advanceTimersByTimeAsync(0);
  expect(timers()).toBe(1);
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(interval);
  expect(read.mock.calls).toEqual([[[query('old'), query('a')]]]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenNthCalledWith(2, [query('a')]);
  expect(reads).toHaveBeenCalledTimes(2);
});

it('R35: a capture during the start read keeps the sale out of requests and the timer', async () => {
  const { start, collection, read, stored } = await setup(sale('a'));
  const timers = clock();
  const queryOrders = collection.storageInstance.query.bind(collection.storageInstance);
  vi.spyOn(collection.storageInstance, 'query').mockImplementationOnce(async prepared => {
    const result = await queryOrders(prepared);
    await (await collection.findOne('a').exec())!.incrementalModify(data => {
      addPaymentOutcome(data, captured('a'), at);
      return data;
    });
    return result;
  });
  await start();
  expect((await stored()).paymentOutcomes).toEqual([capturedRow]);
  expect(read).not.toHaveBeenCalled();
  expect(timers()).toBe(0);
});

it('R36: stop cancels the timer after a failed start read', async () => {
  const { startOnly, stop, collection, read } = await setup(sale('a'));
  const timers = clock();
  const reads = vi.spyOn(collection.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
  startOnly();
  await vi.advanceTimersByTimeAsync(0);
  expect(timers()).toBe(1);
  stop();
  expect(timers()).toBe(0);
  await vi.advanceTimersByTimeAsync(interval);
  expect(reads).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalled();
});

it('H12 times out a stalled read, ignores its late answer and retries all ages', async () => {
  const { start, askNow, read, stored } = await setup(sale('a'), sale('old', 30 * day));
  clock();
  const warning = vi.spyOn(outboxLogger, 'warn');
  await start();
  let finish!: () => void;
  read.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([captured('a')]); }));
  const run = askNow();
  await vi.advanceTimersByTimeAsync(59_999);
  expect(warning).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(warning).toHaveBeenCalledTimes(1);
  await expect(run).resolves.toBeUndefined();
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect((await stored()).paymentOutcomes).toBeUndefined();
  await vi.advanceTimersByTimeAsync(interval - 60_000);
  expect(read).toHaveBeenNthCalledWith(3, [query('old'), query('a')]);
});

it('H13 asks and stores the second batch after the first fails, then retries the first', async () => {
  const sales = Array.from({ length: 51 }, (_, i) => sale(String(i), (51 - i) * 1000));
  const { read, start, stored, askNow } = await setup(...sales);
  const warning = vi.spyOn(outboxLogger, 'warn');
  await start();
  read.mockClear().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([captured('50')]);
  await askNow();
  const first = sales.slice(0, 50).map(order => query(order.id));
  expect(read.mock.calls).toEqual([[first], [[query('50')]]]);
  expect(warning).toHaveBeenCalledTimes(1);
  expect((await stored('50')).paymentOutcomes).toEqual([capturedRow]);
  await askNow();
  expect(read).toHaveBeenNthCalledWith(3, first);
});

it('H16 a failed batch stays owed after a later batch succeeds', async () => {
  const old = Array.from({ length: 50 }, (_, i) => sale(String(i), 30 * day - i * 1000));
  const { read, start, askNow } = await setup(...old, sale('young'));
  clock();
  await start();
  read.mockClear().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
  await askNow();
  const first = old.map(order => query(order.id));
  expect(read.mock.calls).toEqual([[first], [[query('young')]]]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read.mock.calls.slice(2)).toEqual([[first], [[query('young')]]]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read.mock.calls.slice(4)).toEqual([[[query('young')]]]);
});

it('H14 clears the 60 second timer when a read settles in time', async () => {
  const { start } = await setup(sale('a'));
  clock();
  const timers = vi.mocked(setTimeout), clears = vi.mocked(clearTimeout);
  await start();
  const deadlines = timers.mock.calls.flatMap(([, ms], i) => ms === 60_000 ? [timers.mock.results[i].value] : []);
  expect(deadlines).toHaveLength(1);
  expect(clears.mock.calls.filter(([timer]) => deadlines.includes(timer))).toHaveLength(1);
});

it('O1 a failed start read of an old sale is repeated by the timer until it succeeds', async () => {
  const { start, read, stored } = await setup(sale('old', 30 * day));
  const timers = clock();
  read.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockResolvedValue([captured('old')]);
  await start();
  expect(read).toHaveBeenCalledTimes(2);
  expect(timers()).toBe(1);
  await vi.advanceTimersByTimeAsync(interval);
  await vi.waitFor(async () => expect((await stored('old')).paymentOutcomes).toEqual([capturedRow]));
  expect(read.mock.calls.slice(2)).toEqual([[[query('old')]]]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledTimes(3);
  expect(timers()).toBe(1); // only the timeout that fired was ever set
});

it('O2 an owed read of an old sale that finds nothing ends the timer', async () => {
  const { start, read } = await setup(sale('old', 30 * day));
  const timers = clock();
  read.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
  await start();
  await vi.advanceTimersByTimeAsync(interval);
  expect(read.mock.calls.slice(2)).toEqual([[[query('old')]]]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledTimes(3);
  expect(timers()).toBe(1);
});

it('O3 an old sale is asked about once the app offers the read', async () => {
  const { start, read, ask } = await setup(sale('old', 30 * day));
  const timers = clock();
  ask.mockReturnValue(undefined);
  await start();
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).not.toHaveBeenCalled();
  expect(timers()).toBe(2);
  ask.mockReturnValue(read);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read.mock.calls).toEqual([[[query('old')]]]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledTimes(1);
  expect(timers()).toBe(2);
});

it('O4 an owed read that fails again comes back 15 minutes later, one timer at a time', async () => {
  const { start, read } = await setup(sale('old', 30 * day));
  const timers = clock();
  for (let i = 0; i < 3; i++) read.mockRejectedValueOnce(new Error('offline'));
  await start();
  expect(timers()).toBe(1);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledTimes(3);
  expect(timers()).toBe(2);
  await vi.advanceTimersByTimeAsync(interval - 1);
  expect(read).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(read.mock.calls.slice(3)).toEqual([[[query('old')]]]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledTimes(4);
  expect(timers()).toBe(2);
});

it('O5 a failed second batch of old sales has all 51 asked about again', async () => {
  const sales = Array.from({ length: 51 }, (_, i) => sale(String(i), 30 * day - i * 1000));
  const { start, read } = await setup(...sales);
  const timers = clock();
  read.mockImplementation(async batch => {
    if (batch.length === 1) throw new Error('offline');
    return [];
  });
  await start();
  read.mockReset().mockResolvedValue([]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read.mock.calls).toEqual([[sales.slice(0, 50).map(order => query(order.id))], [[query('50')]]]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledTimes(2);
  expect(timers()).toBe(1);
});

it('O6 an old sale settled another way ends the timer of an owed read', async () => {
  const { start, read, collection } = await setup(sale('old', 30 * day));
  const timers = clock();
  read.mockRejectedValue(new Error('offline'));
  await start();
  expect(timers()).toBe(1);
  await (await collection.findOne('old').exec())!.incrementalModify(data => {
    addPaymentOutcome(data, failed('old', true), at);
    return data;
  });
  expect(timers()).toBe(0);
});

it('O7 stop clears the timer of an owed read of an old sale', async () => {
  const { start, stop, read } = await setup(sale('old', 30 * day));
  const timers = clock();
  read.mockRejectedValue(new Error('offline'));
  await start();
  expect(timers()).toBe(1);
  stop();
  expect(timers()).toBe(0);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read).toHaveBeenCalledTimes(2);
});

it.each(['absent', 'throws'])('O8 nothing open keeps no timer after the read was %s, an old sale then starts one', async mode => {
  const { start, read, ask, collection } = await setup();
  const timers = clock();
  if (mode === 'absent') ask.mockReturnValueOnce(undefined);
  else vi.spyOn(collection.storageInstance, 'findDocumentsById').mockRejectedValueOnce(new Error('disk')).mockRejectedValueOnce(new Error('disk'));
  await start();
  expect(timers()).toBe(0);
  await collection.insert(sale('old', 30 * day));
  expect(timers()).toBe(1);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read.mock.calls).toEqual([[[query('old')]]]);
});
