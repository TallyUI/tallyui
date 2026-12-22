// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { createOrderOutbox, type OrderOutbox, type OrderOutboxOptions } from './order-outbox';

type Route = NonNullable<OrderOutboxOptions['orderPay']>;
type Send = OrderOutboxOptions['transport']['send'];
const epoch = Date.parse('2026-12-21T10:00:00.000Z');
function order(i: number) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1200 });
  return finalizeOrder(builder.getSnapshot(), { recordId: uuidv7(), now: new Date(epoch + i * 1000) });
}
const [a, b] = [1, 2].map(order);
const applied = { status: 'applied', serverRefs: { orderId: '203', displayId: '#804', totalMinor: 1200 } } as const;
const unauthorized = { status: 'retry', reason: 'unauthorized' } as const;
const inMotion = { status: 'retry', reason: 'payment_in_motion' } as const;
const accepted: Send = async batch => ({ kind: 'results', results: batch.map(({ id }) => ({ id, ...applied })) });
let db: RxDatabase;
let collection: RxCollection<PosOrder>;
let outbox: OrderOutbox;
const stored = async (sale: PosOrder) => (await collection.storageInstance.findDocumentsById([sale.id], false))[0];
const MAX_LINK_READS = 200;
let linkReads = 0;

function setup(pushed = [a.id]) {
  const send = vi.fn<Send>(accepted);
  const settlePushed = vi.fn<Route['settlePushed']>().mockResolvedValue(unauthorized);
  const pushedRecordIds = async () => {
    if (++linkReads > MAX_LINK_READS) throw new Error('pushedRecordIds read too often');
    return pushed;
  };
  const orderPay = { pushedRecordIds, settlePushed, pushedSettled: async () => {}, attach: () => () => {} };
  outbox = createOrderOutbox({ collection, transport: { send }, deviceId: 'till', random: () => 0.5, orderPay });
  const batches = () => send.mock.calls.map(([batch]) => batch.map(command => command.id));
  const state = () => firstValueFrom(outbox.state$);
  const next = async () => {
    const at = (await state()).nextAttemptAt;
    expect(at).toBeGreaterThan(Date.now());
    await vi.advanceTimersByTimeAsync(at! - Date.now());
  };
  const prompt = async () => {
    await outbox.flush();
    for (let i = 0; i < 2; i++) {
      expect((await state()).authRequired).not.toBe(true);
      await next();
    }
    expect(await state()).toMatchObject({ authRequired: true, lastRetryReason: 'unauthorized',
      sending: false, nextAttemptAt: undefined });
  };
  return { send, batches, state, next, prompt, settlePushed };
}

beforeEach(async () => {
  db = await createRxDatabase({ name: `pushed${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  ({ pos_orders: collection } = await db.addCollections({ pos_orders: posOrderCollection() }));
  linkReads = 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(epoch);
});

afterEach(async () => {
  outbox.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
  expect(linkReads, 'the outbox read the links round and round').toBeLessThanOrEqual(MAX_LINK_READS);
});

it('Pushed sign-in A1 pauses after three unauthorized runs and keeps the original command pending', async () => {
  await collection.insert(a);
  const { prompt, settlePushed, batches } = setup();
  await prompt();
  expect(settlePushed).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(settlePushed).toHaveBeenCalledTimes(3);
  expect(await stored(a)).toMatchObject({ syncStatus: 'pending', commandId: a.commandId });
  expect(batches()).toEqual([]);
});

it('Pushed sign-in A2 counts two unauthorized sales once per run', async () => {
  await collection.bulkInsert([a, b]);
  const { prompt, settlePushed, batches } = setup([a.id, b.id]);
  await prompt();
  expect(settlePushed.mock.calls.map(([sale]) => sale.id)).toEqual([a.id, b.id, a.id, b.id, a.id, b.id]);
  for (const sale of [a, b]) expect((await stored(sale)).syncStatus).toBe('pending');
  expect(batches()).toEqual([]);
});

it('Pushed sign-in A3 applying a sale clears the prompt and restarts the count', async () => {
  await collection.insert(a);
  const { prompt, state, settlePushed, batches } = setup([a.id, b.id]);
  await prompt();
  settlePushed.mockResolvedValueOnce(applied);
  await outbox.flush();
  expect((await stored(a)).syncStatus).toBe('applied');
  expect((await state()).authRequired).toBe(false);
  await collection.insert(b);
  await prompt();
  expect((await stored(b)).syncStatus).toBe('pending');
  expect(batches()).toEqual([]);
});

it('Pushed sign-in A4 payment_in_motion clears the prompt and schedules a retry', async () => {
  await collection.insert(a);
  const { prompt, state, settlePushed, batches } = setup();
  await prompt();
  settlePushed.mockResolvedValueOnce(inMotion);
  await outbox.flush();
  expect((await state()).authRequired).toBe(false);
  expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
  expect((await stored(a)).syncStatus).toBe('pending');
  expect(batches()).toEqual([]);
});

it.each([
  { reason: 'network' }, { reason: 'timeout' }, { reason: 'status_503' }, { reason: 'bad_body' },
  { reason: 'order_pay_link', local: true },
] as const)('Pushed sign-in A5 $reason leaves the prompt and schedules a retry', async answer => {
  await collection.insert(a);
  const { prompt, state, next, settlePushed, batches } = setup();
  await prompt();
  settlePushed.mockResolvedValueOnce({ status: 'retry', ...answer });
  await outbox.flush();
  expect((await state()).authRequired).toBe(true);
  await next();
  expect(await state()).toMatchObject({ authRequired: true, nextAttemptAt: undefined });
  expect((await stored(a)).syncStatus).toBe('pending');
  expect(batches()).toEqual([]);
});

it('Pushed sign-in A6 a network gap preserves two refused runs', async () => {
  await collection.insert(a);
  const { next, state, settlePushed, batches } = setup();
  await outbox.flush();
  await next();
  settlePushed.mockResolvedValueOnce({ status: 'retry', reason: 'network' });
  await next();
  expect((await state()).authRequired).not.toBe(true);
  await next();
  expect(await state()).toMatchObject({ authRequired: true, nextAttemptAt: undefined });
  expect((await stored(a)).syncStatus).toBe('pending');
  expect(batches()).toEqual([]);
});

it.each(['applied', 'payment_in_motion'])('Pushed sign-in A7 another sale answering %s proves the login every run', async reason => {
  await collection.insert(a);
  const pushed = [a.id];
  const { state, next, settlePushed, batches } = setup(pushed);
  settlePushed.mockImplementation(async sale => sale.id === a.id ? unauthorized : reason === 'applied' ? applied : inMotion);
  for (let i = 0; i < 4; i++) {
    const other = reason === 'applied' ? order(i + 2) : b;
    if (i === 0 || reason === 'applied') {
      pushed.push(other.id);
      await collection.insert(other);
    }
    if (i === 0) await outbox.flush();
    else await next();
    expect((await state()).authRequired).not.toBe(true);
    expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
    expect((await stored(other)).syncStatus).toBe(reason === 'applied' ? 'applied' : 'pending');
  }
  expect(settlePushed.mock.calls.filter(([sale]) => sale.id === a.id)).toHaveLength(4);
  expect((await stored(a)).syncStatus).toBe('pending');
  expect(batches()).toEqual([]);
});

it('Pushed sign-in A8 an accepted ordinary batch clears the prompt and resets the settle count', async () => {
  await collection.insert(a);
  const { prompt, next, state, batches } = setup();
  await prompt();
  await collection.insert(b);
  await outbox.flush();
  expect((await stored(b)).syncStatus).toBe('applied');
  expect((await state()).authRequired).toBe(false);
  for (let i = 0; i < 3; i++) {
    await next();
    expect((await state()).authRequired).toBe(i === 2);
  }
  expect((await stored(a)).syncStatus).toBe('pending');
  expect(batches()).toEqual([[b.commandId]]);
});

it('Pushed sign-in A9 payment_in_motion leaves the ordinary count and its prompt alone', async () => {
  await collection.bulkInsert([a, b]);
  const { prompt, state, send, settlePushed, batches } = setup();
  settlePushed.mockResolvedValue(inMotion);
  send.mockResolvedValue({ kind: 'unauthorized' });
  await prompt();
  send.mockResolvedValueOnce({ kind: 'retry', reason: 'network' });
  await outbox.flush();
  expect((await state()).authRequired).toBe(true);
  expect(settlePushed).toHaveBeenCalledTimes(4);
  for (const sale of [a, b]) expect((await stored(sale)).syncStatus).toBe('pending');
  expect(batches()).toEqual(Array(4).fill([b.commandId]));
});

it('Pushed sign-in A10 the third refused run prompts while an isolated order keeps retrying', async () => {
  await collection.insert(a);
  await collection.insert({ ...b, serverFailures: { since: epoch, reason: 'status_503', isolated: true } });
  const { next, state, send, batches, settlePushed } = setup();
  send.mockResolvedValue({ kind: 'retry', reason: 'status_503' });
  await outbox.flush();
  for (let run = 1; run <= 4; run++) {
    if (run > 1) await next();
    expect(settlePushed).toHaveBeenCalledTimes(run);
    expect(batches()).toEqual(Array(run).fill([b.commandId]));
    expect((await state()).authRequired === true).toBe(run >= 3);
    expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
  }
  for (const sale of [a, b]) expect((await stored(sale)).syncStatus).toBe('pending');
});

it('Pushed sign-in A12 the third refused run prompts while an ordinary batch keeps retrying', async () => {
  await collection.bulkInsert([a, b]);
  const { next, state, send, batches, settlePushed } = setup();
  send.mockResolvedValue({ kind: 'retry', reason: 'status_503' });
  await outbox.flush();
  for (let run = 1; run <= 4; run++) {
    if (run > 1) await next();
    const current = await state();
    expect(current.authRequired === true).toBe(run >= 3);
    expect(current.lastRetryReason).toBe('status_503');
    expect(current.nextAttemptAt).toBeGreaterThan(Date.now());
  }
  expect(settlePushed).toHaveBeenCalledTimes(4);
  expect(batches()).toEqual(Array(4).fill([b.commandId]));
  for (const sale of [a, b]) expect((await stored(sale)).syncStatus).toBe('pending');
});

it('Pushed sign-in A13 an unauthorized batch prompts and parks without raising the settle count', async () => {
  await collection.bulkInsert([a, b]);
  const pushed = [a.id];
  const { prompt, next, state, send, batches, settlePushed } = setup(pushed);
  send.mockResolvedValue({ kind: 'unauthorized' });
  await prompt();
  expect(settlePushed).toHaveBeenCalledTimes(3);

  // With both sales pushed, only the settle count can park the outbox again.
  pushed.push(b.id);
  await outbox.flush();
  await next();
  await next();
  expect(await state()).toMatchObject({ authRequired: true, nextAttemptAt: undefined });
  expect(settlePushed).toHaveBeenCalledTimes(9);
  expect(batches()).toEqual(Array(3).fill([b.commandId]));
});
