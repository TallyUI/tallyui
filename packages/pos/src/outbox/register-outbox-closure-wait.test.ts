// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { RegisterCommandEnvelope } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder, posOrderCollection, UPDATE_UNSENDABLE, UPDATE_UNSENDABLE_MESSAGE, uuidv7, type PosOrder } from '../pos-order';
import { registerCommandCollection, type RegisterCommand } from '../register/register-commands';
import { createBackendNotFound, type BackendNotFound } from './backend-not-found';
import { createRegisterOutbox, REGISTER_COMMAND_DROPPED, type RegisterOutbox, type RegisterOutboxOptions } from './register-outbox';
import type { OutboxState, TransportOutcome } from './types';

type Send = RegisterOutboxOptions['transport']['send'];
const epoch = Date.parse('2026-12-23T10:00:00.000Z');
const unsendable = { code: UPDATE_UNSENDABLE, message: UPDATE_UNSENDABLE_MESSAGE };
const network = { kind: 'retry', reason: 'network' } as const;
const busy = { kind: 'retry', reason: 'status_503' } as const;
const results: TransportOutcome = { kind: 'results', results: [] };
const unauthorized: TransportOutcome = { kind: 'unauthorized' };
const refused: TransportOutcome = { kind: 'refused', status: 403, reason: 'status_403' };

function command(type: RegisterCommand['type'], registerId: string, seq: number, session: string, patch: Partial<RegisterCommand> = {}): RegisterCommand {
  return { key: `${type}:${registerId}-${seq}`, registerId, seq, commandId: uuidv7(), type, version: 1,
    payload: { sessionId: session, registerId }, createdAt: new Date(epoch + seq * 1000).toISOString(),
    updatedAt: new Date(epoch).toISOString(), syncStatus: 'pending', ...patch };
}
const opening = (registerId: string, seq: number, session: string) => command('register.session.open', registerId, seq, session);
const transition = (registerId: string, seq: number, session: string) => command('register.session.transition', registerId, seq, session);
const closing = (registerId: string, seq: number, session: string) => command('register.closure.submit', registerId, seq, session,
  { payload: { sessionId: session, registerId, unsyncedCount: 2, totals: { cash: 1200 } } });
function sale(sessionId: string, patch: Partial<PosOrder> = {}): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1200 });
  return { ...finalizeOrder(builder.getSnapshot(), { recordId: uuidv7(), now: new Date(epoch) }), sessionId, ...patch };
}

let db: RxDatabase;
let collection: RxCollection<RegisterCommand>;
let orders: RxCollection<PosOrder>;
let tracker: BackendNotFound;
let outbox: RegisterOutbox;
let state: OutboxState;
let releases: Array<() => void>;

function gate() {
  let release = () => {};
  const opened = new Promise<void>(resolve => { release = resolve; });
  releases.push(release);
  return { opened, release };
}
/** Lets everything that needs no timer finish. */
const idle = async () => { for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(0); };
const minutes = async (count: number) => { await vi.advanceTimersByTimeAsync(count * 60_000); await idle(); };
const patchSale = async ({ id }: PosOrder, patch: Partial<PosOrder>) => { await (await orders.findOne(id).exec())!.incrementalPatch(patch); await idle(); };
const answer = (order: PosOrder) => patchSale(order, { syncStatus: 'applied' });

const accepted: Send = async batch => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) });
/** Answers 503 to every batch of register `b`, which is sent after register `a`. */
const busyForB: Send = async batch => batch[0].payload.registerId === 'b' ? busy : accepted(batch);

function setup(overrides: Partial<RegisterOutboxOptions> = {}, answerSend: Send = accepted) {
  const send = vi.fn<Send>(answerSend);
  outbox = createRegisterOutbox({ collection, transport: { send }, deviceId: 'till', random: () => 0.5,
    closureWaitsForSales: { orders, backendNotFound: tracker }, ...overrides });
  outbox.state$.subscribe(next => { state = next; });
  return { send, batches: () => send.mock.calls.map(([batch]) => batch.map(({ id }) => id)),
    sent: () => send.mock.calls.flatMap(([batch]) => batch.map(({ id }) => id)) };
}
async function started(...args: Parameters<typeof setup>) {
  const made = setup(...args);
  await idle();
  outbox.start();
  await idle();
  return made;
}
const ids = (...commands: RegisterCommand[]) => commands.map(({ commandId }) => commandId);

beforeEach(async () => {
  db = await createRxDatabase({ name: `closurewait${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  ({ register_commands: collection, pos_orders: orders } = await db.addCollections({
    register_commands: registerCommandCollection(), pos_orders: posOrderCollection() }));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(epoch);
  tracker = createBackendNotFound();
  releases = [];
});

afterEach(async () => {
  outbox?.stop();
  releases.forEach(release => release());
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
});

/** Register a: a cash movement, the closing report of session s1, and the next opening. */
async function ledger(...sales: PosOrder[]) {
  const before = transition('a', 1, 's1');
  const closure = closing('a', 2, 's1');
  const next = opening('a', 3, 's2');
  await collection.bulkInsert([before, closure, next]);
  if (sales.length) await orders.bulkInsert(sales);
  return { before, closure, next };
}

it('W1 without the option a closing report does not wait for its sales', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { batches } = await started({ closureWaitsForSales: undefined });
  expect(batches()).toEqual([ids(before, closure, next)]);
  expect(state).not.toHaveProperty('closureWaitsForSales');
});

it('W2 with no pending sale of its session a closing report goes as without the option', async () => {
  const { before, closure, next } = await ledger(sale('s1', { syncStatus: 'applied' }));
  const { batches } = await started();
  expect(batches()).toEqual([ids(before, closure, next)]);
  expect(state.closureWaitsForSales).toBeUndefined();
});

it('W3 a pending sale holds the closing report and what comes after it, not what is before it or another register', async () => {
  const held = sale('s1');
  const { before, closure, next } = await ledger(held);
  const other = closing('b', 1, 's9');
  await collection.insert(other);
  const { sent } = await started();
  expect(sent()).toEqual(ids(before, other));
  expect(state).toMatchObject({ pending: 2, rejected: 0, closureWaitsForSales: 1 });
  await answer(held);
  expect(sent()).toEqual(ids(before, other, closure, next));
});

const gone: Array<[string, (order: PosOrder) => Promise<void>]> = [
  ['W4 applied', answer],
  ['W5 rejected', order => patchSale(order, { syncStatus: 'rejected', error: { code: 'invalid_payload', message: 'Refused' } })],
  ['W10 unsendable', order => patchSale(order, { error: unsendable })],
  ['W4b deleted', async order => { await (await orders.findOne(order.id).exec())!.remove(); await idle(); }],
  ['W4c no longer in the session', async order => {
    await (await orders.findOne(order.id).exec())!.incrementalModify(row => { delete row.sessionId; return row; });
    await idle();
  }],
];
it.each(gone)('%s: the last holding sale lets the closing report go at once, and the rest after it', async (_name, leave) => {
  const held = sale('s1');
  const { before, closure, next } = await ledger(held);
  const { sent } = await started();
  expect(sent()).toEqual(ids(before));
  await leave(held);
  expect(sent()).toEqual(ids(before, closure, next));
  expect(state).toMatchObject({ pending: 0, closureWaitsForSales: undefined });
});

it('W6 one of two holding sales answered still holds the closing report', async () => {
  const [first, second] = [sale('s1'), sale('s1')];
  const { before, closure, next } = await ledger(first, second);
  const { sent } = await started();
  await answer(first);
  expect(sent()).toEqual(ids(before));
  await answer(second);
  expect(sent()).toEqual(ids(before, closure, next));
});

it.each([
  ['W7 of the next session', () => sale('s2')],
  ["W7 of another register's session", () => sale('s9')],
  ['W8 counted by another report', () => sale('s1', { countedInClosureOf: 's0' })],
  ['W9 that cannot be sent', () => sale('s1', { error: unsendable })],
])('%s: a pending sale does not hold the closing report', async (_name, other) => {
  const { before, closure, next } = await ledger(other());
  const { batches } = await started();
  expect(batches()).toEqual([ids(before, closure, next)]);
});

it('W11 W17 W26 after 30 minutes, not at 28, the closing report goes as stored, and the rest after it', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { send, sent } = await started();
  await minutes(28);
  expect(sent()).toEqual(ids(before));
  expect(state.closureWaitsForSales).toBe(1);
  await minutes(2);
  expect(sent()).toEqual(ids(before, closure, next));
  expect(state.closureWaitsForSales).toBeUndefined();
  const envelope = send.mock.calls.flatMap(([batch]) => batch as RegisterCommandEnvelope[]).find(({ id }) => id === closure.commandId);
  expect(envelope?.payload).toEqual({ sessionId: 's1', registerId: 'a', unsyncedCount: 2, totals: { cash: 1200 } });
});

it('W12 a closing report sent after its wait is retried after a 503, not held again', async () => {
  const closure = closing('a', 1, 's1');
  await collection.insert(closure);
  await orders.insert(sale('s1'));
  const { sent, send } = await started();
  send.mockResolvedValueOnce(busy).mockResolvedValueOnce(busy);
  await minutes(29);
  expect(sent()).toEqual([]);
  await minutes(1);
  expect(sent()).toEqual(ids(closure));
  expect(state).toMatchObject({ lastRetryReason: 'status_503', closureWaitsForSales: undefined });
  await minutes(1);
  expect(sent()).toEqual(ids(closure, closure, closure));
  expect(state.pending).toBe(0);
});

it.each([['W13 sale answered first', true], ['W13 approval dropped first', false]])('%s: the closing report waits for both', async (_name, saleFirst) => {
  const approval = command('register.movement.record', 'a', 1, 's1', { syncStatus: 'rejected', error: { code: 'register_approval_required', message: 'x' } });
  const closure = closing('a', 2, 's1');
  const next = opening('a', 3, 's2');
  await collection.bulkInsert([approval, closure, next]);
  const held = sale('s1');
  await orders.insert(held);
  const { sent } = await started();
  const drop = async () => {
    await (await collection.findOne(approval.key).exec())!.incrementalPatch({ error: { code: REGISTER_COMMAND_DROPPED, message: 'x' } });
    await idle();
  };
  await (saleFirst ? answer(held) : drop());
  expect(sent()).toEqual([]);
  await (saleFirst ? drop() : answer(held));
  expect(sent()).toEqual(ids(closure, next));
});

it('W14 the wait stands still while the store cannot be reached', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  tracker.record(network, Date.now());
  for (let i = 0; i < 120; i++) { await minutes(1); tracker.record(network, Date.now()); }
  expect(sent()).toEqual(ids(before));
  tracker.record(results, Date.now());
  await minutes(29);
  expect(sent()).toEqual(ids(before));
  await minutes(1);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W15 a network failure older than 5 minutes no longer stops the wait', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  tracker.record(network, Date.now());
  await minutes(33);
  expect(sent()).toEqual(ids(before));
  await minutes(3);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W16 a clock jump of 10 hours adds at most two ticks to the wait', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  await minutes(5);
  vi.setSystemTime(Date.now() + 10 * 3_600_000);
  await minutes(23);
  expect(sent()).toEqual(ids(before));
  await minutes(1);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W18 a stopped outbox does not wait on, and goes on from there when started again', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  await minutes(20);
  outbox.stop();
  await idle();
  expect(vi.getTimerCount()).toBe(0);
  await minutes(180);
  outbox.start();
  await minutes(9);
  expect(sent()).toEqual(ids(before));
  await minutes(1);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W19 a new outbox waits its own 30 minutes', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const first = await started();
  await minutes(20);
  outbox.stop();
  const { sent } = await started();
  await minutes(29);
  expect(first.sent()).toEqual(ids(before));
  expect(sent()).toEqual([]);
  await minutes(1);
  expect(sent()).toEqual(ids(closure, next));
});

it('W20 twenty sales answered in a row during a backoff cause one run, after the last', async () => {
  const sales = Array.from({ length: 20 }, () => sale('s1'));
  const closure = closing('a', 1, 's1');
  const other = transition('b', 1, 's9');
  await collection.bulkInsert([closure, other]);
  await orders.bulkInsert(sales);
  const { sent } = await started({}, busyForB);
  expect(sent()).toEqual(ids(other));
  for (const one of sales.slice(0, -1)) await answer(one);
  expect(sent()).toEqual(ids(other));
  expect(state.closureWaitsForSales).toBe(1);
  await answer(sales[19]);
  expect(sent()).toEqual(ids(other, closure, other));
});

it('W21 a sale answered while another register is being sent is not lost', async () => {
  const held = sale('s1');
  const closure = closing('a', 1, 's1');
  const other = transition('b', 1, 's9');
  await collection.bulkInsert([closure, other]);
  await orders.insert(held);
  const { opened, release } = gate();
  const { sent } = await started({}, async batch => { if (batch[0].payload.registerId === 'b') await opened; return accepted(batch); });
  expect(sent()).toEqual(ids(other));
  await answer(held);
  expect(sent()).toEqual(ids(other));
  release();
  await idle();
  expect(sent()).toEqual(ids(other, closure));
});

it('W21b a sale answered after a run last read the orders is not lost', async () => {
  const held = sale('s1');
  const closure = closing('a', 1, 's1');
  await collection.insert(closure);
  await orders.insert(held);
  const { sent } = setup();
  await idle();
  const { opened, release } = gate();
  // The run reads the orders for its state, before sending and for its last state. That third answer is handed over late.
  let reads = 0;
  const query = orders.storageInstance.query.bind(orders.storageInstance);
  vi.spyOn(orders.storageInstance, 'query').mockImplementation(async prepared => {
    const rows = await query(prepared);
    if (++reads === 3) await opened;
    return rows;
  });
  outbox.start();
  await idle();
  expect([reads, state.sending]).toEqual([3, true]);
  await answer(held);
  expect(sent()).toEqual([]);
  release();
  await idle();
  expect(sent()).toEqual(ids(closure));
  expect(state).toMatchObject({ pending: 0, sending: false, closureWaitsForSales: undefined });
});

it('W22 a refused sale sent again holds the closing report again', async () => {
  const held = sale('s1');
  const refused = sale('s1', { syncStatus: 'rejected', error: { code: 'invalid_payload', message: 'Refused' } });
  const { before, closure, next } = await ledger(held, refused);
  const { sent } = await started();
  expect(state.closureWaitsForSales).toBe(1);
  await patchSale(refused, { syncStatus: 'pending', error: undefined });
  await answer(held);
  expect(sent()).toEqual(ids(before));
  await answer(refused);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W23 two registers each wait for their own sales, and the state counts both', async () => {
  const [a1, a2, b1] = [sale('s1'), sale('s1'), sale('s9')];
  const [first, second] = [closing('a', 1, 's1'), closing('b', 1, 's9')];
  await collection.bulkInsert([first, second]);
  await orders.bulkInsert([a1, a2, b1]);
  const { sent } = await started();
  expect(sent()).toEqual([]);
  expect(state.closureWaitsForSales).toBe(3);
  await answer(b1);
  expect(sent()).toEqual(ids(second));
  expect(state.closureWaitsForSales).toBe(2);
  await answer(a1);
  await answer(a2);
  expect(sent()).toEqual(ids(second, first));
  expect(state.closureWaitsForSales).toBeUndefined();
});

it('W24 a failed read of the orders sends no closing report; the usual backoff tries again', async () => {
  const closure = closing('a', 1, 's1');
  await collection.insert(closure);
  const { sent } = setup();
  await idle();
  vi.spyOn(orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
  outbox.start();
  await idle();
  expect(sent()).toEqual([]);
  expect(state.lastRetryReason).toMatch(/^error: /);
  expect(state.nextAttemptAt).toBeGreaterThan(Date.now());
  await minutes(1);
  expect(sent()).toEqual(ids(closure));
});

it('W24b orders that can never be read hold the closing report for 30 minutes, not for ever', async () => {
  const closure = closing('a', 1, 's1');
  await collection.insert(closure);
  vi.spyOn(orders.storageInstance, 'query').mockRejectedValue(new Error('disk'));
  const { sent } = await started();
  await minutes(28);
  expect(sent()).toEqual([]);
  await minutes(4);
  expect(sent()).toEqual(ids(closure));
});

it('W25 the state counts the sales down, and nothing held is stuck', async () => {
  const sales = [sale('s1'), sale('s1'), sale('s1')];
  const { before, closure, next } = await ledger(...sales);
  const other = transition('b', 1, 's9');
  await collection.insert(other);
  const { sent } = await started({}, busyForB);
  await minutes(20);
  expect(state.stuck?.commandIds).toEqual(ids(other));
  const counts = [state.closureWaitsForSales];
  for (const one of sales) { await answer(one); counts.push(state.closureWaitsForSales); }
  expect(counts).toEqual([3, 2, 1, undefined]);
  expect(sent().filter(id => id !== other.commandId)).toEqual(ids(before, closure, next));
});

it('W25b a closing report held after failed sends loses its stuck clock', async () => {
  const closure = closing('a', 1, 's1');
  await collection.insert(closure);
  let down = true;
  const { sent } = await started({}, async batch => down ? busy : accepted(batch));
  await minutes(20);
  expect(state.stuck?.commandIds).toEqual(ids(closure));
  const late = sale('s1');
  await orders.insert(late);
  await minutes(10);
  expect(state).toMatchObject({ stuck: undefined, closureWaitsForSales: 1 });
  const before = sent().length;
  down = false;
  await answer(late);
  expect(sent()).toHaveLength(before + 1);
  expect(state.pending).toBe(0);
});

it.each([['W27 the last sale is answered', true], ['W27 the wait ends', false]])('%s: a switched-off outbox sends nothing', async (_name, answered) => {
  const held = sale('s1');
  const { before, closure, next } = await ledger(held);
  let enabled = false;
  const { sent } = await started({ isEnabled: () => enabled });
  if (answered) await answer(held);
  else await minutes(40);
  expect(sent()).toEqual([]);
  enabled = true;
  await outbox.flush();
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W28 only the first of two closing reports is looked at; the second then waits for its own sales', async () => {
  const [first, between, second] = [closing('a', 1, 's1'), transition('a', 2, 's2'), closing('a', 3, 's2')];
  await collection.bulkInsert([first, between, second]);
  const [ofFirst, ofSecond, alsoSecond] = [sale('s1'), sale('s2'), sale('s2')];
  await orders.bulkInsert([ofFirst, ofSecond, alsoSecond]);
  const { sent } = await started();
  expect(sent()).toEqual([]);
  expect(state.closureWaitsForSales).toBe(1);
  await answer(ofFirst);
  expect(sent()).toEqual(ids(first, between));
  expect(state.closureWaitsForSales).toBe(2);
  await answer(ofSecond);
  await answer(alsoSecond);
  expect(sent()).toEqual(ids(first, between, second));
});

it('W29 the tracker knows when the last outcome was a network failure', () => {
  const others: TransportOutcome[] = [results, { kind: 'unauthorized' }, { kind: 'refused', status: 413, reason: 'status_413' },
    { kind: 'retry', reason: 'status_404' }, { kind: 'retry', reason: 'timeout' }];
  expect(tracker.networkFailedAt()).toBeUndefined();
  for (const [i, other] of others.entries()) {
    tracker.record(network, epoch + i);
    expect(tracker.networkFailedAt()).toBe(epoch + i);
    tracker.record(other, epoch + i);
    expect(tracker.networkFailedAt()).toBeUndefined();
  }
  tracker = createBackendNotFound();
  let missing: { since: number } | undefined;
  tracker.backendMissing$.subscribe(next => { missing = next; });
  const notFound = { kind: 'retry', reason: 'status_404' } as const;
  for (const [i, outcome] of [notFound, notFound, network].entries()) tracker.record(outcome, epoch + i);
  expect(missing).toBeUndefined();
  tracker.record(notFound, epoch + 3);
  expect(missing).toEqual({ since: epoch });
});

it("W30 without its own tracker the outbox counts 404s on the option's", async () => {
  await collection.insert(transition('a', 1, 's1'));
  let missing: { since: number } | undefined;
  tracker.backendMissing$.subscribe(next => { missing = next; });
  const { send } = await started({}, async () => ({ kind: 'retry', reason: 'status_404' }));
  expect([send.mock.calls.length, missing]).toEqual([1, undefined]);
  await minutes(1);
  expect(send.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(missing).toEqual({ since: epoch });
  expect(state.backendMissing).toEqual({ since: epoch });
});

/** Ticks through `count` minutes one by one, so the two-tick clamp hides nothing. */
const tickThrough = async (count: number) => { for (let i = 0; i < count; i++) await minutes(1); };

it('W31 the wait stands still while the store asks for a sign-in, however long ago it did', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  tracker.record(unauthorized, Date.now());
  await tickThrough(600);
  expect(sent()).toEqual(ids(before));
  tracker.record(results, Date.now());
  await minutes(29);
  expect(sent()).toEqual(ids(before));
  await minutes(1);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W32 after the sign-in the wait runs on from the time already counted', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  await minutes(20);
  tracker.record(unauthorized, Date.now());
  await tickThrough(180);
  tracker.record(results, Date.now());
  await idle();
  expect(sent()).toEqual(ids(before));
  await minutes(9);
  expect(sent()).toEqual(ids(before));
  await minutes(1);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W33 a network failure after the sign-in was asked for stops the wait for 5 minutes only', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  tracker.record(unauthorized, Date.now());
  tracker.record(network, Date.now());
  await minutes(33);
  expect(sent()).toEqual(ids(before));
  await minutes(3);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W34 signed out, the last holding sale answered still lets the closing report go at once', async () => {
  const held = sale('s1');
  const { before, closure, next } = await ledger(held);
  const { sent } = await started();
  tracker.record(unauthorized, Date.now());
  await tickThrough(40);
  expect(sent()).toEqual(ids(before));
  expect(tracker.signInNeeded()).toBe(true);
  await answer(held);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W35 the wait runs while the last outcome is a refusal', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  tracker.record(refused, Date.now());
  await minutes(28);
  expect(sent()).toEqual(ids(before));
  await minutes(2);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('W36 the tracker knows whether the last outcome asked for a sign-in', () => {
  expect(tracker.signInNeeded()).toBe(false);
  for (const other of [results, refused, network, { kind: 'retry', reason: 'status_404' }, { kind: 'retry', reason: 'timeout' }] as TransportOutcome[]) {
    tracker.record(unauthorized, epoch);
    expect(tracker.signInNeeded()).toBe(true);
    tracker.record(other, epoch);
    expect(tracker.signInNeeded()).toBe(false);
  }
});

const refusedCommand = () => command('register.session.transition', 'a', 1, 's1', { syncStatus: 'rejected', error: { code: 'invalid_payload', message: 'Refused' } });

it('W37 a requeue whose own read of the orders fails once still counts its command and sends it', async () => {
  const command = refusedCommand();
  await collection.bulkInsert([command, closing('b', 1, 's9')]);
  await orders.insert(sale('s9'));
  // Not started: no subscription starts a run beside the requeue, so the one failing read is the requeue's.
  const { sent } = setup();
  await idle();
  vi.spyOn(orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
  await expect(outbox.requeue()).resolves.toBe(1);
  await idle();
  expect(sent()).toEqual(ids(command));
  expect(state).toMatchObject({ pending: 1, rejected: 0, closureWaitsForSales: 1 });
});

it('W37b a requeue counts its command while the orders cannot be read, and the usual backoff sends it', async () => {
  const command = refusedCommand();
  await collection.bulkInsert([command, closing('b', 1, 's9')]);
  await orders.insert(sale('s9'));
  const { sent } = await started();
  const query = vi.spyOn(orders.storageInstance, 'query').mockRejectedValue(new Error('disk'));
  await expect(outbox.requeue()).resolves.toBe(1);
  await idle();
  query.mockRestore();
  expect(sent()).toEqual([]);
  expect(state.lastRetryReason).toMatch(/^error: /);
  expect(state.nextAttemptAt).toBeGreaterThan(Date.now());
  await minutes(1);
  expect(sent()).toEqual(ids(command));
});

it('W38 a requeue with nothing to put back rejects when the read of the orders fails', async () => {
  await collection.insert(closing('b', 1, 's9'));
  await orders.insert(sale('s9'));
  await started();
  vi.spyOn(orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
  await expect(outbox.requeue()).rejects.toThrow('disk');
});
