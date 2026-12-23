// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import type { SettleOutcome } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { createPushedSettler } from '../order-pay';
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
  const pushedRecordIds = vi.fn(async () => {
    if (++linkReads > MAX_LINK_READS) throw new Error('pushedRecordIds read too often');
    return pushed;
  });
  const orderPay = { pushedRecordIds, settlePushed, pushedSettled: async () => {}, attach: () => () => {} };
  outbox = createOrderOutbox({ collection, transport: { send }, deviceId: 'till', random: () => 0.5, orderPay });
  const batches = () => send.mock.calls.map(([batch]) => batch.map(command => command.id));
  const state = () => firstValueFrom(outbox.state$);
  const next = async () => {
    const at = (await state()).nextAttemptAt;
    expect(at).toBeGreaterThan(Date.now());
    await vi.advanceTimersByTimeAsync(at! - Date.now());
  };
  const prompt = async (parked = false) => {
    await outbox.flush();
    for (let i = 0; i < 2; i++) {
      expect((await state()).authRequired).not.toBe(true);
      await next();
    }
    const current = await state();
    expect(current).toMatchObject({ authRequired: true, lastRetryReason: 'unauthorized', sending: false });
    if (parked) expect(current.nextAttemptAt).toBeUndefined();
    else expect(current.nextAttemptAt).toBeGreaterThan(Date.now());
  };
  return { send, batches, state, next, prompt, settlePushed, pushedRecordIds };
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

it('Pushed sign-in A1 keeps retrying the original command after three unauthorized runs', async () => {
  await collection.insert(a);
  const { prompt, next, state, settlePushed, batches } = setup();
  await prompt();
  expect(settlePushed).toHaveBeenCalledTimes(3);
  await next();
  expect(settlePushed.mock.calls.map(([sale]) => sale.commandId)).toEqual(Array(4).fill(a.commandId));
  expect((await state()).authRequired).toBe(true);
  expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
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
  const { prompt, next, state, settlePushed, batches } = setup([a.id, b.id]);
  await prompt();
  settlePushed.mockResolvedValueOnce(applied);
  await next();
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
  { reason: 'payment_methods_unknown' }, { reason: 'order_pay_link', local: true },
] as const)('Pushed sign-in A5 $reason leaves the prompt and schedules a retry', async answer => {
  await collection.insert(a);
  const { prompt, state, next, settlePushed, batches } = setup();
  await prompt();
  settlePushed.mockResolvedValueOnce({ status: 'retry', ...answer });
  await outbox.flush();
  expect((await state()).authRequired).toBe(true);
  await next();
  expect((await state()).authRequired).toBe(true);
  expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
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
  expect((await state()).authRequired).toBe(true);
  expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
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
  await prompt(true);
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

it('Pushed sign-in A13 only the ordinary unauthorized batch parks the outbox', async () => {
  await collection.bulkInsert([a, b]);
  const pushed = [a.id];
  const { prompt, next, state, send, batches, settlePushed } = setup(pushed);
  send.mockResolvedValue({ kind: 'unauthorized' });
  await prompt(true);
  expect(settlePushed).toHaveBeenCalledTimes(3);

  pushed.push(b.id);
  await outbox.flush();
  await next();
  await next();
  expect((await state()).authRequired).toBe(true);
  expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
  expect(settlePushed).toHaveBeenCalledTimes(9);
  expect(batches()).toEqual(Array(3).fill([b.commandId]));
});

it('Pushed sign-in A14 the timer retries both the refused sale and the one with a 503', async () => {
  await collection.bulkInsert([a, b]);
  const { next, state, settlePushed, batches } = setup([a.id, b.id]);
  settlePushed.mockImplementation(async sale => sale.id === a.id ? unauthorized : { status: 'retry', reason: 'status_503' });
  await outbox.flush();
  for (let run = 1; run <= 4; run++) {
    if (run > 1) await next();
    const current = await state();
    expect(current.authRequired === true).toBe(run >= 3);
    expect(current.lastRetryReason).toBe('status_503');
    expect(current.nextAttemptAt).toBeGreaterThan(Date.now());
  }
  expect(settlePushed.mock.calls.map(([sale]) => sale.id)).toEqual([a.id, b.id, a.id, b.id, a.id, b.id, a.id, b.id]);
  expect(batches()).toEqual([]);
});

it('Pushed sign-in A15 counts refusals when the second link read of each run fails', async () => {
  await collection.bulkInsert([a, b]);
  const { next, state, settlePushed, pushedRecordIds, batches } = setup();
  settlePushed.mockImplementation(async () => {
    pushedRecordIds.mockRejectedValueOnce(new Error('second link read'));
    return unauthorized;
  });
  await outbox.flush();
  for (let run = 1; run <= 3; run++) {
    if (run > 1) await next();
    expect(pushedRecordIds).toHaveBeenCalledTimes(2 * run);
    expect(settlePushed).toHaveBeenCalledTimes(run);
    const current = await state();
    expect(current.lastRetryReason).toBe('order_pay_links');
    expect(current.authRequired === true).toBe(run === 3);
    expect(current.nextAttemptAt).toBeGreaterThan(Date.now());
  }
  expect(batches()).toEqual([]);
});

it('Pushed sign-in A16 three flushes prompt without sending an isolated sale before its deadline', async () => {
  await collection.insert({ ...b, serverFailures: { since: epoch, reason: 'status_503', isolated: true } });
  const { state, send, batches, settlePushed } = setup();
  send.mockResolvedValue({ kind: 'retry', reason: 'status_503' });
  await outbox.flush();
  const deadline = (await state()).nextAttemptAt;
  expect(deadline).toBeGreaterThan(Date.now());
  await collection.insert(a);
  for (let run = 1; run <= 3; run++) {
    await outbox.flush();
    expect(settlePushed).toHaveBeenCalledTimes(run);
    expect((await state()).authRequired === true).toBe(run === 3);
    expect((await state()).nextAttemptAt).toBe(deadline);
  }
  expect(batches()).toEqual([[b.commandId]]);
});

it('Pushed sign-in A17 stop during a refused run leaves the count unchanged', async () => {
  await collection.insert(a);
  const { next, state, send, settlePushed } = setup();
  await outbox.flush();
  await next();
  await collection.insert(b);
  send.mockImplementationOnce(async () => {
    outbox.stop();
    return { kind: 'retry', reason: 'network' };
  });
  await next();
  expect(settlePushed).toHaveBeenCalledTimes(3);
  expect((await state()).authRequired).not.toBe(true);
  expect((await state()).nextAttemptAt).toBeUndefined();
  send.mockResolvedValueOnce({ kind: 'retry', reason: 'network' });
  await outbox.flush();
  expect((await state()).authRequired).toBe(true);
});

it('Pushed sign-in A18 a refused 403 batch leaves the prompt up after three unauthorized runs', async () => {
  await collection.bulkInsert([a, b]);
  const { next, state, send, batches, settlePushed } = setup();
  const refused = { status: 403, reason: 'Forbidden' };
  send.mockResolvedValue({ kind: 'refused', ...refused });
  await outbox.flush();
  for (let run = 1; run <= 2; run++) {
    expect((await state()).authRequired).not.toBe(true);
    await next();
  }
  expect(await state()).toMatchObject({ authRequired: true, refused });
  const prompts: boolean[] = [];
  const subscription = outbox.state$.subscribe(current => prompts.push(current.authRequired === true));
  await next();
  await next();
  subscription.unsubscribe();
  expect(prompts).not.toContain(false);
  expect(await state()).toMatchObject({ authRequired: true, refused });
  expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
  expect(settlePushed).toHaveBeenCalledTimes(5);
  expect(batches()).toEqual(Array(5).fill([b.commandId]));
  for (const sale of [a, b]) expect((await stored(sale)).syncStatus).toBe('pending');
});

it('Pushed sign-in A19 a refused 413 batch proves the login each run', async () => {
  await collection.bulkInsert([a, b]);
  const { next, state, send, batches, settlePushed } = setup();
  send.mockResolvedValue({ kind: 'refused', status: 413, reason: 'Too large' });
  await outbox.flush();
  for (let run = 1; run <= 4; run++) {
    if (run > 1) await next();
    expect((await state()).authRequired).toBe(false);
  }
  expect(settlePushed).toHaveBeenCalledTimes(4);
  expect(batches()).toEqual(Array(4).fill([b.commandId]));
});

it('Pushed sign-in A20 payment_in_motion clears the prompt despite a refused 403 batch', async () => {
  await collection.bulkInsert([a, b]);
  const { next, state, send, batches, settlePushed } = setup();
  send.mockResolvedValue({ kind: 'refused', status: 403, reason: 'Forbidden' });
  await outbox.flush();
  await next();
  await next();
  expect((await state()).authRequired).toBe(true);
  settlePushed.mockResolvedValueOnce(inMotion);
  await next();
  expect((await state()).authRequired).toBe(false);
  expect(settlePushed).toHaveBeenCalledTimes(4);
  expect(batches()).toEqual(Array(4).fill([b.commandId]));
});

async function settleLastSale() {
  const pushed: string[] = [];
  const { prompt, state, send, settlePushed, batches } = setup(pushed);
  await collection.insert(a);
  send.mockResolvedValue({ kind: 'unauthorized' });
  await prompt(true);
  pushed.push(a.id);
  settlePushed.mockResolvedValueOnce(applied);
  await outbox.flush();
  expect((await stored(a)).syncStatus).toBe('applied');
  expect(batches()).toEqual(Array(3).fill([a.commandId]));
  return { prompt, state, batches };
}

it('Pushed sign-in D1 settling the last ordinary sale clears the prompt in that run', async () => {
  const { state } = await settleLastSale();
  expect((await state()).authRequired).toBe(false);
});

it('Pushed sign-in D5 the prompt stays up when the outbox is stopped before the run that proved the login ends', async () => {
  const pushed: string[] = [];
  const { prompt, state, send, settlePushed } = setup(pushed);
  await collection.insert(a);
  send.mockResolvedValue({ kind: 'unauthorized' });
  await prompt(true);
  pushed.push(a.id);
  settlePushed.mockImplementationOnce(async () => { outbox.stop(); return applied; });
  await outbox.flush();
  expect((await stored(a)).syncStatus).toBe('applied');
  expect((await state()).authRequired).toBe(true);
});

it('Pushed sign-in D2 a new ordinary sale needs three more unauthorized answers to prompt', async () => {
  const { prompt, batches } = await settleLastSale();
  await collection.insert(b);
  await prompt(true);
  expect(batches().slice(3)).toEqual(Array(3).fill([b.commandId]));
});

it('Pushed sign-in D3 settling a sale leaves the prompt up while an isolated sale waits', async () => {
  const pushed: string[] = [];
  const { state, send, settlePushed, batches } = setup(pushed);
  await collection.insert({ ...b, serverFailures: { since: epoch, reason: 'status_503', isolated: true } });
  send.mockResolvedValueOnce({ kind: 'retry', reason: 'status_503' });
  await outbox.flush();
  const deadline = (await state()).nextAttemptAt;
  expect(deadline).toBeGreaterThan(Date.now());
  await collection.insert(a);
  send.mockResolvedValue({ kind: 'unauthorized' });
  for (let i = 0; i < 3; i++) await outbox.flush();
  expect((await state()).authRequired).toBe(true);
  pushed.push(a.id);
  settlePushed.mockResolvedValueOnce(applied);
  await outbox.flush();
  expect((await stored(a)).syncStatus).toBe('applied');
  expect((await stored(b)).syncStatus).toBe('pending');
  expect((await state()).nextAttemptAt).toBe(deadline);
  expect((await state()).authRequired).toBe(true);
  expect(batches()).toEqual([[b.commandId], [a.commandId], [a.commandId], [a.commandId]]);
});

it('Pushed sign-in D4 the prompt clears although a pushed sale still waits', async () => {
  const pushed: string[] = [];
  const { prompt, state, send, settlePushed } = setup(pushed);
  await collection.bulkInsert([a, b]);
  send.mockResolvedValue({ kind: 'unauthorized' });
  await prompt(true);
  pushed.push(a.id, b.id);
  settlePushed.mockImplementation(async sale => sale.id === a.id ? applied : unauthorized);
  await outbox.flush();
  expect((await stored(a)).syncStatus).toBe('applied');
  expect((await stored(b)).syncStatus).toBe('pending');
  expect((await state()).authRequired).toBe(false);
});

/** What the outbox is told when the store's answer to a settle of `sale` becomes `outcome`, through the real settler. */
const settled = (outcome: SettleOutcome) => (sale: PosOrder) => createPushedSettler({
  links: { get: async () => ({ state: 'pushed', recordId: sale.id, pushId: uuidv7(), at: sale.createdAt, currency: 'EUR',
    storeOrderId: '203', displayId: '#804', totalMinor: 1200 }), all: async () => [], pushedRecordIds: async () => [sale.id] },
  linkWriter: { put: async () => {}, clear: async () => true }, journal: { get: async () => undefined },
  context: { connectorId: 'shop', baseUrl: 'https://shop.test', headers: {} },
  settle: { pay: async () => ({ outcome, recorded: [] }) },
}).settlePushed(sale);
const jwt = { kind: 'refused', code: 'jwt_auth_invalid_token', message: 'No', forbidden: true } as const;
const forbiddenAnswers: Array<[string, SettleOutcome]> = [
  ['P2 jwt_auth_invalid_token', jwt],
  ['P3 wcpos_money_in_motion', { kind: 'refused', code: 'wcpos_money_in_motion', message: 'No', forbidden: true }],
  ['P4 an unknown code', { kind: 'retry', reason: 'some_waf_block', forbidden: true }],
];

it.each(forbiddenAnswers)('Pushed sign-in A21 a settle answered 403 leaves the prompt up: %s', async (_row, outcome) => {
  await collection.insert(a);
  const { prompt, next, state, settlePushed } = setup();
  await prompt();
  settlePushed.mockImplementation(settled(outcome));
  const prompts: boolean[] = [];
  const subscription = outbox.state$.subscribe(current => prompts.push(current.authRequired === true));
  await next();
  await next();
  subscription.unsubscribe();
  expect(settlePushed).toHaveBeenCalledTimes(5);
  expect(prompts).not.toContain(false);
  expect((await state()).lastRetryReason).toBe(outcome.kind === 'refused' ? outcome.code : 'some_waf_block');
  expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
  expect((await stored(a)).syncStatus).toBe('pending');
});

it.each(forbiddenAnswers)('Pushed sign-in A22 a settle answered 403 keeps the count of two and adds nothing: %s', async (_row, outcome) => {
  await collection.insert(a);
  const { next, state, settlePushed } = setup();
  await outbox.flush();
  await next();
  settlePushed.mockImplementationOnce(settled(outcome));
  await next();
  expect((await state()).authRequired).not.toBe(true);
  await next();
  expect(settlePushed).toHaveBeenCalledTimes(4);
  expect((await state()).authRequired).toBe(true);
});

// Front desk: no prompt for a 403 jwt_auth_* for now, same as the product sync. A choice, not an accident.
it('Pushed sign-in A23 only jwt_auth_* 403 answers never raise the prompt', async () => {
  await collection.insert(a);
  const { next, state, settlePushed } = setup();
  settlePushed.mockImplementation(settled(jwt));
  await outbox.flush();
  for (let run = 1; run <= 6; run++) {
    if (run > 1) await next();
    expect(settlePushed).toHaveBeenCalledTimes(run);
    expect((await state()).authRequired).not.toBe(true);
    expect((await state()).nextAttemptAt).toBeGreaterThan(Date.now());
  }
  expect((await stored(a)).syncStatus).toBe('pending');
});

it('Pushed sign-in A24 a sale rejected on a 403 leaves the prompt up', async () => {
  await collection.insert(a);
  const { prompt, next, state, settlePushed } = setup();
  await prompt();
  settlePushed.mockImplementationOnce(settled({ kind: 'refused', code: 'payment_refused', message: 'No', forbidden: true }));
  await next();
  expect(await stored(a)).toMatchObject({ syncStatus: 'rejected', error: { code: 'store_refused' } });
  expect((await state()).authRequired).toBe(true);
});

it('Pushed sign-in A25 the same code without the 403 still proves the login', async () => {
  await collection.insert(a);
  const { prompt, next, state, settlePushed } = setup();
  await prompt();
  settlePushed.mockImplementationOnce(settled({ kind: 'refused', code: 'wcpos_money_in_motion', message: 'No' }));
  await next();
  expect((await state()).authRequired).toBe(false);
});

it('Pushed sign-in A26 a 403 after an accepted answer in the same run does not take the proof back', async () => {
  const pushed: string[] = [];
  const { prompt, state, send, settlePushed } = setup(pushed);
  await collection.bulkInsert([a, b]);
  send.mockResolvedValue({ kind: 'unauthorized' });
  await prompt(true);
  pushed.push(a.id, b.id);
  settlePushed.mockImplementation(async sale => sale.id === a.id ? applied : settled(jwt)(sale));
  await outbox.flush();
  expect(settlePushed.mock.calls.map(([sale]) => sale.id)).toEqual([a.id, b.id]);
  expect((await stored(a)).syncStatus).toBe('applied');
  expect((await stored(b)).syncStatus).toBe('pending');
  expect((await state()).authRequired).toBe(false);
});

it('Pushed sign-in A27 a 403 after an unauthorized answer in the same run does not cancel it', async () => {
  await collection.bulkInsert([a, b]);
  const { next, state, settlePushed } = setup([a.id, b.id]);
  settlePushed.mockImplementation(async sale => sale.id === a.id ? unauthorized : settled(jwt)(sale));
  await outbox.flush();
  for (let run = 2; run <= 3; run++) {
    expect((await state()).authRequired).not.toBe(true);
    await next();
  }
  expect(settlePushed.mock.calls.map(([sale]) => sale.id)).toEqual([a.id, b.id, a.id, b.id, a.id, b.id]);
  expect((await state()).authRequired).toBe(true);
});
