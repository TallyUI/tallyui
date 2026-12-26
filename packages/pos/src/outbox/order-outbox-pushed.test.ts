// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import type { LogEntry } from '../logging';
import { createOrderBuilder } from '../order/order-builder';
import { addOrderPayJournalCollection, createOrderPayStore, OrderPayJournalNotReadyError } from '../order-pay';
import { finalizeOrder, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { createBackendNotFound } from './backend-not-found';
import { outboxLogger } from './logger';
import { createOrderOutbox, isRequeueableOrder, type OrderOutbox, type OrderOutboxOptions } from './order-outbox';

type Route = NonNullable<OrderOutboxOptions['orderPay']>;
type Send = OrderOutboxOptions['transport']['send'];
const epoch = Date.parse('2026-12-21T10:00:00.000Z');
function order(i: number) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1200 });
  return finalizeOrder(builder.getSnapshot(), { recordId: uuidv7(), now: new Date(epoch + i * 1000) });
}
const [a, b, c] = [1, 2, 3].map(order);
const serverRefs = { orderId: '203', displayId: '#804', totalMinor: 1200 };
const applied = { status: 'applied', serverRefs } as const;
const retry = { status: 'retry', reason: 'payment_in_motion' } as const;
const error = { code: 'store_refused', message: 'Refused', data: { orderId: '203', displayId: '#804', recorded: 0 } };
const accepted: Send = async batch => ({ kind: 'results', results: batch.map(({ id }) => ({ id, ...applied })) });
let db: RxDatabase;
let collection: RxCollection<PosOrder>;
let outboxes: OrderOutbox[];
const stored = async (order: PosOrder) => (await collection.storageInstance.findDocumentsById([order.id], false))[0];

const MAX_LINK_READS = 200;
let linkReads = 0;
afterEach(() => {
  const reads = linkReads;
  linkReads = 0;
  expect(reads, 'the outbox read the links round and round').toBeLessThanOrEqual(MAX_LINK_READS);
});

function setup(pushed: string[] = [a.id], overrides: Partial<OrderOutboxOptions> = {}) {
  const send = vi.fn<Send>(accepted);
  const pushedRecordIds = vi.fn<Route['pushedRecordIds']>().mockResolvedValue(pushed);
  const settlePushed = vi.fn<Route['settlePushed']>().mockResolvedValue(retry);
  const pushedSettled = vi.fn<Route['pushedSettled']>().mockResolvedValue(undefined);
  // A pass that goes round for ever ends here, and afterEach fails it by name.
  const bounded = async () => {
    if (++linkReads > MAX_LINK_READS) throw new Error('pushedRecordIds read too often');
    return pushedRecordIds();
  };
  const orderPay = { pushedRecordIds: bounded, settlePushed, pushedSettled, attach: () => () => {} };
  const outbox = createOrderOutbox({ collection, transport: { send }, deviceId: 'till', random: () => 0.5, orderPay, ...overrides });
  outboxes.push(outbox);
  const batches = () => send.mock.calls.map(([batch]) => batch.map(command => command.id));
  const state = () => firstValueFrom(outbox.state$);
  return { outbox, send, batches, state, pushedRecordIds, settlePushed, pushedSettled };
}

beforeEach(async () => {
  db = await createRxDatabase({ name: `pushed${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  ({ pos_orders: collection } = await db.addCollections({ pos_orders: posOrderCollection() }));
  outboxes = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(epoch);
});

afterEach(async () => {
  for (const outbox of outboxes) outbox.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
});

it('a pushed row never goes out as a create', async () => {
  await collection.bulkInsert([a, b, c]);
  const { outbox, batches, send, state } = setup([a.id], { isolateAfterAttempts: 1 });
  const fail = { kind: 'retry', reason: 'status_503' } as const;
  send.mockResolvedValueOnce(fail).mockResolvedValueOnce(fail);
  await outbox.flush();
  await outbox.flush(); // The first probe fails.
  await outbox.flush(); // The second probe succeeds, isolating B.
  expect(batches()).toEqual([[b.commandId, c.commandId], [b.commandId], [c.commandId]]);
  await vi.advanceTimersByTimeAsync((await state()).nextAttemptAt! - Date.now());
  expect(batches()).toEqual([[b.commandId, c.commandId], [b.commandId], [c.commandId], [b.commandId]]);
  expect((await stored(a)).syncStatus).toBe('pending');
});

it('an isolated sale that turns out to be pushed is settled, not sent again', async () => {
  await collection.bulkInsert([b, c]);
  const ids: string[] = [];
  const { outbox, batches, send, state, settlePushed } = setup(ids, { isolateAfterAttempts: 1 });
  const fail = { kind: 'retry', reason: 'status_503' } as const;
  send.mockResolvedValueOnce(fail).mockResolvedValueOnce(fail);
  for (let i = 0; i < 3; i++) await outbox.flush(); // Isolates B.
  const sent = [[b.commandId, c.commandId], [b.commandId], [c.commandId]];
  expect(batches()).toEqual(sent);
  ids.push(b.id);
  await vi.advanceTimersByTimeAsync((await state()).nextAttemptAt! - Date.now());
  expect(batches()).toEqual(sent);
  expect(settlePushed.mock.calls.map(([row]) => row.id)).toEqual([b.id]);
  expect((await stored(b)).syncStatus).toBe('pending');
});

it('a waiting pushed sale is tried again while another sale sits isolated', async () => {
  await collection.bulkInsert([a, b, c]);
  const { outbox, batches, send, state, settlePushed } = setup([a.id], { isolateAfterAttempts: 1 });
  send.mockImplementation(async (batch, ...rest) => batch.some(command => command.id === b.commandId)
    ? { kind: 'retry', reason: 'status_503' } : accepted(batch, ...rest));
  for (let i = 0; i < 3; i++) await outbox.flush(); // Isolates B, which keeps failing.
  expect(batches()).toEqual([[b.commandId, c.commandId], [b.commandId], [c.commandId]]);
  for (let i = 0; i < 2; i++) {
    settlePushed.mockClear();
    await vi.advanceTimersByTimeAsync((await state()).nextAttemptAt! - Date.now());
    expect(settlePushed.mock.calls.map(([row]) => row.id)).toEqual([a.id]);
    expect((await stored(a)).syncStatus).toBe('pending');
  }
  settlePushed.mockResolvedValue(applied);
  await vi.advanceTimersByTimeAsync((await state()).nextAttemptAt! - Date.now());
  expect((await stored(a)).syncStatus).toBe('applied');
  expect((await stored(b)).syncStatus).toBe('pending');
});

it('a link stored during a batch still keeps its row back', async () => {
  await collection.bulkInsert([a, b]);
  const { outbox, pushedRecordIds, batches, settlePushed } = setup();
  pushedRecordIds.mockResolvedValueOnce([]);
  await outbox.flush();
  expect(batches()).toEqual([[b.commandId]]);
  expect(settlePushed).toHaveBeenCalledTimes(1);
  expect((await stored(a)).sentVersion).toBeUndefined();
});

it.each([new Error('private read error'), new OrderPayJournalNotReadyError()])('a failed link read holds every send', async cause => {
  await collection.bulkInsert([a, b]);
  const { outbox, pushedRecordIds, send, state, batches, settlePushed } = setup();
  const warn = vi.spyOn(outboxLogger, 'warn');
  pushedRecordIds.mockRejectedValueOnce(cause);
  await outbox.flush();
  expect(send).not.toHaveBeenCalled();
  expect(settlePushed).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(warn.mock.calls)).not.toContain(cause.message);
  expect(await state()).toMatchObject({ lastRetryReason: 'order_pay_links', nextAttemptAt: epoch + 1000 });
  await vi.advanceTimersByTimeAsync(1000);
  expect(batches()).toEqual([[b.commandId]]);
  expect(send.mock.calls[0][0][0].attempt).toBe(1);
});

it.each([2, 3])('the link lookup is retried every batch', async successfulReads => {
  await collection.bulkInsert([b, c]);
  const { outbox, pushedRecordIds, state, batches } = setup([], { batchSize: 1 });
  for (let i = 0; i < successfulReads; i++) pushedRecordIds.mockResolvedValueOnce([]);
  pushedRecordIds.mockRejectedValueOnce(new Error('disk'));
  const before = await stored(c);
  await outbox.flush();
  expect(batches()).toEqual([[b.commandId]]);
  expect(await stored(c)).toStrictEqual(before);
  expect(await state()).toMatchObject({ pending: 1, lastRetryReason: 'order_pay_links', nextAttemptAt: epoch + 1000 });
  await outbox.flush();
  expect(pushedRecordIds.mock.calls.length).toBeGreaterThan(successfulReads + 1);
  expect(batches()).toEqual([[b.commandId], [c.commandId]]);
});

it('a held run shows as a sync problem', async () => {
  await collection.bulkInsert([a, b]);
  const { outbox, pushedRecordIds, state } = setup();
  pushedRecordIds.mockRejectedValue(new Error('disk'));
  await outbox.flush();
  expect(await state()).toMatchObject({ pending: 2, sending: false, lastRetryReason: 'order_pay_links', nextAttemptAt: epoch + 1000 });
});

async function ordinaryBatches() {
  const { ordinary } = await db.addCollections({ ordinary: posOrderCollection() });
  await ordinary.bulkInsert([a, b, c]);
  const { outbox, send } = setup([], { collection: ordinary, orderPay: undefined, batchSize: 2 });
  await outbox.flush();
  return send.mock.calls.map(([batch]) => batch);
}

it('sales made during a hold go out in order', async () => {
  const { outbox, pushedRecordIds, send } = setup([], { batchSize: 2 });
  pushedRecordIds.mockRejectedValueOnce(new Error('disk')).mockRejectedValueOnce(new Error('disk'));
  await collection.insert(a);
  await outbox.flush();
  await collection.insert(b);
  await outbox.flush();
  expect(send).not.toHaveBeenCalled();
  await collection.insert(c);
  await outbox.flush();
  expect(send.mock.calls.map(([batch]) => batch)).toStrictEqual(await ordinaryBatches());
});

it('a hold changes no row', async () => {
  await collection.bulkInsert([a, b, c]);
  const { outbox, pushedRecordIds } = setup();
  pushedRecordIds.mockRejectedValue(new Error('disk'));
  const before = await Promise.all([a, b, c].map(stored));
  await outbox.flush();
  await outbox.flush();
  expect(await Promise.all([a, b, c].map(stored))).toStrictEqual(before);
});

it("with no pushed sale the sends are today's", async () => {
  await collection.bulkInsert([c, b, a]);
  const { outbox, send, settlePushed } = setup([], { batchSize: 2 });
  await outbox.flush();
  expect(send.mock.calls.map(([batch]) => batch)).toStrictEqual(await ordinaryBatches());
  expect(settlePushed).not.toHaveBeenCalled();
});

it.each([applied, { status: 'rejected', error } as const])('a pushed row is settled, not created', async result => {
  await collection.insert({ ...a, serverFailures: { since: epoch, reason: 'status_503', isolated: true } });
  const { outbox, send, settlePushed, state } = setup();
  settlePushed.mockResolvedValue(result);
  const logged: LogEntry[] = [];
  outboxLogger.addSink({ id: 'pushed', levels: ['info', 'warn'], write: entry => logged.push(entry) });
  try { await outbox.flush(); } finally { outboxLogger.removeSink('pushed'); }
  expect(settlePushed).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  const row = await stored(a);
  expect(row).toMatchObject({ commandId: a.commandId, syncStatus: result.status, updatedAt: new Date(epoch).toISOString(),
    ...(result.status === 'applied' ? { serverRefs } : { error }) });
  expect([row.sentVersion, row.serverFailures, row.warnings, row.toCheckSessionId]).toEqual([undefined, undefined, undefined, undefined]);
  expect(await state()).toMatchObject({ sending: false, pending: 0, rejected: result.status === 'applied' ? 0 : 1 });
  expect(logged.map(entry => entry.syncRecord)).toEqual([{ collection: 'pos_orders', recordId: a.id,
    ...(result.status === 'applied' ? { outcome: 'ok' } : { outcome: 'failed', code: error.code, reason: error.message }) }]);
});

it.each(['payment_in_motion', 'order_pay_pushed'])('a pushed row waiting for the store stays pending', async reason => {
  await collection.bulkInsert([a, b, c]);
  const before = await stored(a);
  const { outbox, settlePushed, pushedSettled, batches, state } = setup([a.id], { batchSize: 1 });
  if (reason === 'order_pay_pushed') settlePushed.mockRejectedValue(new Error('boom'));
  await outbox.flush();
  expect(settlePushed).toHaveBeenCalledTimes(1);
  expect(pushedSettled).not.toHaveBeenCalled();
  const { serverFailures, _rev, _meta, ...row } = await stored(a);
  expect({ ...row, _rev: before._rev, _meta: before._meta }).toStrictEqual(before);
  expect(serverFailures).toStrictEqual({ since: epoch, reason, isolated: false });
  expect(batches()).toEqual([[b.commandId], [c.commandId]]);
  expect(await state()).toMatchObject({ pending: 1, sending: false, lastRetryReason: reason, nextAttemptAt: epoch + 1000 });
});

it.each(['settling', 'sending'])('a pushed sale rung up mid-run is settled', async during => {
  await collection.insert(a);
  const ids = during === 'settling' ? [a.id, c.id] : [a.id];
  const { outbox, settlePushed, send, batches, state } = setup(ids);
  async function ringUp() {
    if (during === 'sending') ids.push(c.id);
    await collection.insert(c);
  }
  if (during === 'sending') {
    await collection.insert(b);
    send.mockImplementationOnce(async batch => { await ringUp(); return accepted(batch); });
  } else {
    settlePushed.mockImplementationOnce(async () => { await ringUp(); return retry; });
  }
  settlePushed.mockImplementation(async row => row.id === a.id ? retry : applied);
  outbox.start();
  await outbox.flush();
  expect(settlePushed.mock.calls.map(([row]) => row.id)).toEqual([a.id, c.id]);
  expect((await stored(c)).syncStatus).toBe('applied');
  expect(batches()).toEqual(during === 'sending' ? [[b.commandId]] : []);
  expect(await state()).toMatchObject({ pending: 1, lastRetryReason: retry.reason });
});

it('the link clears only after the row has left pending', async () => {
  await collection.bulkInsert([a, b, { ...c, syncStatus: 'applied', serverRefs }]);
  const { outbox, send, settlePushed, pushedSettled } = setup([c.id, b.id, a.id]);
  settlePushed.mockResolvedValueOnce(applied);
  const seen: Array<[string, string, string]> = [];
  pushedSettled.mockImplementation(async row => {
    seen.push([row.id, row.syncStatus, (await stored(row)).syncStatus]);
    if (row.id === a.id) throw new Error('disk');
  });
  const warn = vi.spyOn(outboxLogger, 'warn');
  const before = await Promise.all([b, c].map(stored));
  await outbox.flush();
  expect(settlePushed.mock.calls.map(([row]) => row.id)).toEqual([a.id, b.id]);
  expect(seen.sort()).toEqual([[a.id, 'applied', 'applied'], [c.id, 'applied', 'applied']].sort());
  expect(warn).toHaveBeenCalledTimes(1);
  const written = await stored(a);
  await outbox.flush();
  expect(seen.filter(([id]) => id === a.id)).toHaveLength(2);
  expect(seen.some(([id]) => id === b.id)).toBe(false);
  expect(await stored(a)).toStrictEqual(written);
  const { serverFailures, _rev, _meta, ...row } = await stored(b);
  expect([{ ...row, _rev: before[0]._rev, _meta: before[0]._meta }, await stored(c)]).toStrictEqual(before);
  expect(serverFailures).toStrictEqual({ since: epoch, reason: retry.reason, isolated: false });
  expect(send).not.toHaveBeenCalled();
});

it('a changed command stays pending and keeps its link', async () => {
  const doc = await collection.insert(a);
  const commandId = uuidv7();
  const { outbox, settlePushed, pushedSettled, send } = setup();
  settlePushed.mockImplementationOnce(async () => {
    await doc.incrementalPatch({ commandId });
    return applied;
  });
  await outbox.flush();
  expect(await stored(a)).toMatchObject({ commandId, syncStatus: 'pending' });
  expect(pushedSettled).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('stopping during a pushed turn hands over no further row', async () => {
  await collection.bulkInsert([b, a]);
  const { outbox, settlePushed, pushedSettled, send } = setup([b.id, a.id]);
  settlePushed.mockImplementationOnce(async () => { outbox.stop(); return applied; });
  await outbox.flush();
  expect(settlePushed.mock.calls.map(([row]) => row.id)).toEqual([a.id]);
  expect(pushedSettled).not.toHaveBeenCalled();
  expect((await stored(b)).syncStatus).toBe('pending');
  expect(send).not.toHaveBeenCalled();
});

it.each(['store_order_paid', 'store_order_changed', 'store_refused', 'store_order_gone'])(
  'a refused pushed row is never resent', async code => {
    await collection.insert(a);
    const { outbox, send, settlePushed, pushedSettled, pushedRecordIds } = setup();
    settlePushed.mockResolvedValue({ status: 'rejected', error: { ...error, code } });
    pushedSettled.mockImplementation(async () => { pushedRecordIds.mockResolvedValue([]); });
    await outbox.flush();
    const refused = await stored(a);
    expect(refused).toMatchObject({ syncStatus: 'rejected', error: { code } });
    expect(pushedSettled).toHaveBeenCalledTimes(1);
    expect(isRequeueableOrder(refused)).toBe(false);
    expect(await outbox.requeue([a.id])).toBe(0);
    await outbox.flush();
    expect(await stored(a)).toStrictEqual(refused);
    expect(send).not.toHaveBeenCalled();
  });

it('held sales go out once the journal opens', async () => {
  const journal = await addOrderPayJournalCollection(db);
  let opens = 0;
  const { links } = createOrderPayStore(async () => {
    if (++opens === 1) throw new Error('open failed');
    return journal;
  });
  await collection.bulkInsert([b, c]);
  const { outbox, send, batches, pushedRecordIds, state } = setup();
  pushedRecordIds.mockImplementation(links.pushedRecordIds);
  await outbox.flush();
  expect(send).not.toHaveBeenCalled();
  expect(await state()).toMatchObject({ pending: 2, lastRetryReason: 'order_pay_links' });
  await vi.advanceTimersByTimeAsync(1000);
  expect(opens).toBe(2);
  expect(batches()).toEqual([[b.commandId, c.commandId]]);
  expect((await state()).pending).toBe(0);
});

const minute = 60_000;
const locked = { ...retry, reason: 'wcpos_payment_locked', displayId: '#804' };
const offline = { ...retry, reason: 'network' };
const local = { ...retry, reason: 'order_pay_link', local: true } as const;

it('Pushed clock P1 flags a payment lock after 15 minutes under the same command', async () => {
  await collection.insert(a);
  const { outbox, settlePushed, send, state } = setup();
  settlePushed.mockResolvedValue(locked);
  await outbox.flush();
  vi.setSystemTime(epoch + 15 * minute - 1);
  await outbox.flush();
  expect((await state()).stuck).toBeUndefined();
  vi.setSystemTime(epoch + 15 * minute);
  await outbox.flush();
  expect((await state()).stuck?.orders).toStrictEqual([{ commandId: a.commandId, since: epoch, firstFailedAt: epoch,
    reason: 'wcpos_payment_locked', pushed: { displayId: '#804' } }]);
  expect(await stored(a)).toMatchObject({ commandId: a.commandId, syncStatus: 'pending' });
  expect(send).not.toHaveBeenCalled();
});

it('Pushed clock P2 keeps the first failure and reports the latest reason when payment is in motion', async () => {
  await collection.insert(a);
  const { outbox, settlePushed, send, state } = setup();
  settlePushed.mockResolvedValueOnce(locked).mockResolvedValue({ ...retry, displayId: '#804' });
  await outbox.flush();
  vi.setSystemTime(epoch + 15 * minute - 1);
  await outbox.flush();
  expect((await state()).stuck).toBeUndefined();
  vi.setSystemTime(epoch + 15 * minute);
  await outbox.flush();
  expect((await state()).stuck?.orders).toStrictEqual([{ commandId: a.commandId, since: epoch, firstFailedAt: epoch,
    reason: 'payment_in_motion', pushed: { displayId: '#804' } }]);
  expect(await stored(a)).toMatchObject({ commandId: a.commandId, syncStatus: 'pending' });
  expect(send).not.toHaveBeenCalled();
});

it('Pushed clock P3 flags a local link failure after 15 minutes', async () => {
  await collection.insert(a);
  const { outbox, settlePushed, state } = setup();
  settlePushed.mockResolvedValue(local);
  await outbox.flush();
  vi.setSystemTime(epoch + 15 * minute);
  await outbox.flush();
  expect((await state()).stuck?.orders).toStrictEqual([{ commandId: a.commandId, since: epoch, firstFailedAt: epoch,
    reason: 'order_pay_link', pushed: {} }]);
});

it('Pushed clock P4 reports a pushed sale alongside an isolated sale with its own reason', async () => {
  await collection.bulkInsert([a, b, c]);
  const { outbox, send, settlePushed, state } = setup([a.id], { isolateAfterAttempts: 1 });
  settlePushed.mockResolvedValue(locked);
  send.mockImplementation(async (batch, ...rest) => batch.some(command => command.id === b.commandId)
    ? { kind: 'retry', reason: 'status_503' } : accepted(batch, ...rest));
  for (let i = 0; i < 3; i++) await outbox.flush();
  vi.setSystemTime(epoch + 15 * minute);
  await outbox.flush();
  expect((await stored(b)).serverFailures?.isolated).toBe(true);
  expect((await state()).stuck?.orders).toStrictEqual([
    { commandId: a.commandId, since: epoch, firstFailedAt: epoch, reason: locked.reason, pushed: { displayId: '#804' } },
    { commandId: b.commandId, since: epoch, firstFailedAt: epoch, reason: 'status_503' },
  ]);
});

it('Pushed clock P5 stores no failure for 20 minutes of network retries', async () => {
  await collection.insert(a);
  const { outbox, settlePushed, state } = setup();
  settlePushed.mockResolvedValue(offline);
  await outbox.flush();
  await vi.advanceTimersByTimeAsync(20 * minute);
  expect(settlePushed.mock.calls.length).toBeGreaterThan(1);
  expect((await state()).stuck).toBeUndefined();
  expect((await stored(a)).serverFailures).toBeUndefined();
});

it('Pushed clock P6 leaves a 20 minute network gap out of 15 answered minutes', async () => {
  await collection.insert(a);
  const { outbox, settlePushed, state } = setup();
  await outbox.flush();
  vi.setSystemTime(epoch + 10 * minute);
  settlePushed.mockResolvedValue(offline);
  await outbox.flush();
  await vi.advanceTimersByTimeAsync(20 * minute);
  settlePushed.mockResolvedValue(locked);
  await outbox.flush();
  expect((await state()).stuck).toBeUndefined();
  vi.setSystemTime(epoch + 35 * minute - 1);
  await outbox.flush();
  expect((await state()).stuck).toBeUndefined();
  vi.setSystemTime(epoch + 35 * minute);
  await outbox.flush();
  expect((await state()).stuck?.orders).toStrictEqual([{ commandId: a.commandId, since: epoch + 20 * minute,
    firstFailedAt: epoch, reason: locked.reason, pushed: { displayId: '#804' } }]);
});

it('Pushed clock P7 a local failure resumes only its own paused clock', async () => {
  await collection.bulkInsert([a, b]);
  const { outbox, settlePushed, state } = setup([a.id, b.id]);
  await outbox.flush();
  vi.setSystemTime(epoch + 10 * minute);
  settlePushed.mockResolvedValue(offline);
  await outbox.flush();
  vi.setSystemTime(epoch + 30 * minute);
  settlePushed.mockImplementation(async row => row.id === a.id ? offline : local);
  await outbox.flush();
  expect((await state()).stuck).toBeUndefined();
  vi.setSystemTime(epoch + 35 * minute);
  await outbox.flush();
  expect((await state()).stuck?.orders).toStrictEqual([{ commandId: b.commandId, since: epoch + 20 * minute,
    firstFailedAt: epoch, reason: local.reason, pushed: {} }]);
});

it('Pushed clock P8 restores a stuck sale before the first settle supplies its store number', async () => {
  await collection.insert(a);
  const first = setup();
  first.settlePushed.mockResolvedValue(locked);
  await first.outbox.flush();
  vi.setSystemTime(epoch + 16 * minute);
  await first.outbox.flush();
  first.outbox.stop();
  expect((await stored(a)).serverFailures).toStrictEqual({ since: epoch, reason: locked.reason, isolated: false });
  const { outbox, settlePushed, state } = setup();
  let restored;
  settlePushed.mockImplementationOnce(async () => {
    restored = (await state()).stuck?.orders;
    return locked;
  });
  await outbox.flush();
  const entry = { commandId: a.commandId, since: epoch, reason: locked.reason };
  expect(restored).toStrictEqual([entry]);
  expect((await state()).stuck?.orders).toStrictEqual([{ ...entry, pushed: { displayId: '#804' } }]);
});

it('Pushed clock P9 applying a flagged sale clears its entry and stored failure', async () => {
  await collection.insert(a);
  const { outbox, settlePushed, state } = setup();
  await outbox.flush();
  vi.setSystemTime(epoch + 15 * minute);
  await outbox.flush();
  expect((await state()).stuck?.commandIds).toEqual([a.commandId]);
  expect((await stored(a)).serverFailures).toBeDefined();
  settlePushed.mockResolvedValue(applied);
  await outbox.flush();
  expect((await state()).stuck).toBeUndefined();
  expect((await stored(a)).serverFailures).toBeUndefined();
  expect((await stored(a)).syncStatus).toBe('applied');
});

it('Pushed clock P10 flags repeated settlePushed rejections after 15 minutes', async () => {
  await collection.insert(a);
  const { outbox, settlePushed, state } = setup();
  settlePushed.mockRejectedValue(new Error('boom'));
  await outbox.flush();
  vi.setSystemTime(epoch + 15 * minute);
  await outbox.flush();
  expect((await state()).stuck?.orders).toStrictEqual([{ commandId: a.commandId, since: epoch, firstFailedAt: epoch,
    reason: 'order_pay_pushed', pushed: {} }]);
});

it('Pushed clock P11 a new sale is sent and applied while the pushed sale stays flagged', async () => {
  await collection.insert(a);
  const { outbox, batches, state } = setup([a.id], { initialBackoffMs: minute });
  outbox.start();
  await vi.advanceTimersByTimeAsync(15 * minute);
  expect((await state()).stuck?.commandIds).toEqual([a.commandId]);
  await collection.insert(b);
  await new Promise(resolve => setImmediate(resolve));
  expect(batches()).toEqual([[b.commandId]]);
  expect((await stored(b)).syncStatus).toBe('applied');
  expect((await state()).stuck?.commandIds).toEqual([a.commandId]);
});

it('Pushed clock P12 flags only the local failure in either order alongside a network failure', async () => {
  const { other } = await db.addCollections({ other: posOrderCollection() });
  for (const [rows, localOrder] of [[collection, a], [other, b]] as const) {
    const start = Date.now();
    await rows.bulkInsert([a, b]);
    const { outbox, settlePushed, state } = setup([a.id, b.id], { collection: rows });
    settlePushed.mockImplementation(async row => row.id === localOrder.id ? local : offline);
    await outbox.flush();
    vi.setSystemTime(start + 15 * minute - 1);
    await outbox.flush();
    expect((await state()).stuck).toBeUndefined();
    vi.setSystemTime(start + 15 * minute);
    await outbox.flush();
    expect((await state()).stuck?.orders).toStrictEqual([{ commandId: localOrder.commandId, since: start,
      firstFailedAt: start, reason: local.reason, pushed: {} }]);
    outbox.stop();
  }
});

it('Pushed clock P13 flags the older payment lock despite the younger network failure', async () => {
  await collection.bulkInsert([a, b]);
  const { outbox, settlePushed, state } = setup([a.id, b.id]);
  settlePushed.mockImplementation(async row => row.id === a.id ? locked : offline);
  await outbox.flush();
  vi.setSystemTime(epoch + 15 * minute - 1);
  await outbox.flush();
  expect((await state()).stuck).toBeUndefined();
  vi.setSystemTime(epoch + 15 * minute);
  await outbox.flush();
  expect((await state()).stuck?.orders).toStrictEqual([{ commandId: a.commandId, since: epoch, firstFailedAt: epoch,
    reason: locked.reason, pushed: { displayId: '#804' } }]);
});

it('Pushed clock P14 sends a sale inserted while storing the pushed sale’s serverFailures', async () => {
  const doc = await collection.insert(a);
  const { outbox, batches } = setup();
  const modify = doc.incrementalModify.bind(doc);
  const write = vi.spyOn(doc, 'incrementalModify').mockImplementationOnce(async modifier => {
    await collection.insert(b);
    return modify(modifier);
  });
  outbox.start();
  await new Promise(resolve => setImmediate(resolve));
  expect(write).toHaveBeenCalledTimes(1);
  expect((await stored(a)).serverFailures).toStrictEqual({ since: epoch, reason: retry.reason, isolated: false });
  expect(batches()).toEqual([[b.commandId]]);
  expect((await stored(b)).syncStatus).toBe('applied');
});

it('Pushed clock P15 retries payment in motion on the timer while the ordinary batch is refused', async () => {
  await collection.bulkInsert([a, b]);
  const { outbox, send, settlePushed, state } = setup([a.id], { initialBackoffMs: minute });
  const refused = { status: 413, reason: 'Too large' };
  send.mockResolvedValue({ kind: 'refused', ...refused });
  await outbox.flush();
  expect(await state()).toMatchObject({ refused, lastRetryReason: 'refused', nextAttemptAt: epoch + minute });
  await vi.advanceTimersByTimeAsync(15 * minute - 1);
  expect((await state()).stuck).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  expect(settlePushed.mock.calls.length).toBeGreaterThan(1);
  expect((await state()).stuck?.orders).toStrictEqual([{ commandId: a.commandId, since: epoch, firstFailedAt: epoch,
    reason: retry.reason, pushed: {} }]);
});

it('Pushed clock P16 parks a refused ordinary batch when no pushed sale waits', async () => {
  await collection.insert(b);
  const { outbox, send, state } = setup([]);
  const refused = { status: 413, reason: 'Too large' };
  send.mockResolvedValue({ kind: 'refused', ...refused });
  await outbox.flush();
  expect(await state()).toMatchObject({ refused, lastRetryReason: 'refused', nextAttemptAt: undefined });
  await vi.advanceTimersByTimeAsync(15 * minute);
  expect(send).toHaveBeenCalledTimes(1);
});

type Settled = Awaited<ReturnType<Route['settlePushed']>>;
const signedOut: Settled = { status: 'retry', reason: 'unauthorized' };
/** A pushed sale whose first answer the tracker already heard. */
async function reached(first: Settled) {
  await collection.insert(a);
  const tracker = createBackendNotFound();
  const made = setup([a.id], { backendNotFound: tracker });
  made.settlePushed.mockResolvedValue(first);
  await made.outbox.flush();
  return { ...made, tracker, heard: () => [tracker.networkFailedAt(), tracker.signInNeeded()] };
}
const starts: Array<[string, Settled, [number | undefined, boolean]]> = [
  ['network', offline, [epoch, false]], ['unauthorized', signedOut, [undefined, true]]];

it.each([['network', offline, [epoch + 5000, false]], ['unauthorized', signedOut, [undefined, true]]] as const)(
  'Z1 a pushed sale answered %s tells the tracker, at the time of the answer', async (_name, result, heard) => {
    await collection.insert(a);
    const tracker = createBackendNotFound();
    const { outbox, settlePushed } = setup([a.id], { backendNotFound: tracker });
    settlePushed.mockImplementation(async () => { vi.setSystemTime(epoch + 5000); return result; });
    await outbox.flush();
    expect([tracker.networkFailedAt(), tracker.signInNeeded()]).toEqual(heard);
  });

const answers: Array<[string, Settled]> = [['applied', applied], ['rejected', { status: 'rejected', error }],
  ['status_503', { status: 'retry', reason: 'status_503' }], ['timeout', { status: 'retry', reason: 'timeout' }],
  ['forbidden', { status: 'retry', reason: 'store_refused', forbidden: true }]];
it.each(starts.flatMap(([start, first, before]) => answers.map(([name, next]) => ({ start, first, before, name, next }))))(
  'Z2 after $start, a pushed sale answered $name clears both', async ({ first, before, next }) => {
    const { outbox, settlePushed, heard } = await reached(first);
    expect(heard()).toEqual(before);
    settlePushed.mockResolvedValue(next);
    await outbox.flush();
    expect(settlePushed).toHaveBeenCalledTimes(2);
    expect(heard()).toEqual([undefined, false]);
  });

it.each(starts)('Z3 after %s, a failure on the till itself changes neither', async (_start, first, before) => {
  const { outbox, settlePushed, heard } = await reached(first);
  vi.setSystemTime(epoch + 5000);
  settlePushed.mockResolvedValue({ status: 'retry', reason: 'order_pay_links', local: true });
  await outbox.flush();
  expect(heard()).toEqual(before);
  settlePushed.mockRejectedValue(new Error('disk'));
  await outbox.flush();
  expect(settlePushed).toHaveBeenCalledTimes(3);
  expect(heard()).toEqual(before);
});

it('Z4 a pushed sale leaves the count of 404 answers alone', async () => {
  await collection.bulkInsert([a, b]);
  const { outbox, send, settlePushed, state } = setup();
  send.mockResolvedValue({ kind: 'retry', reason: 'status_404' });
  for (let i = 0; i < 2; i++) await outbox.flush();
  expect((await state()).backendMissing).toBeUndefined();
  settlePushed.mockResolvedValue(applied); // Settled first in the run, before the third 404.
  await outbox.flush();
  expect((await stored(a)).syncStatus).toBe('applied');
  expect((await state()).backendMissing).toEqual({ since: epoch });
});

it('Z4 404 answers to a pushed sale do not count', async () => {
  const { outbox, settlePushed, state } = await reached({ status: 'retry', reason: 'status_404' });
  for (let i = 0; i < 3; i++) await outbox.flush();
  expect(settlePushed).toHaveBeenCalledTimes(4);
  expect((await state()).backendMissing).toBeUndefined();
});
