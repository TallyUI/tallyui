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
import { createOrderOutbox, type OrderOutbox, type OrderOutboxOptions } from './order-outbox';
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
let orderOutbox: OrderOutbox | undefined;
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
  orderOutbox?.stop();
  orderOutbox = undefined;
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

it('W27 the last sale is answered: a switched-off outbox sends nothing', async () => {
  const held = sale('s1');
  const { before, closure, next } = await ledger(held);
  let enabled = false;
  const { sent } = await started({ isEnabled: () => enabled });
  await answer(held);
  expect(sent()).toEqual([]);
  enabled = true;
  await outbox.flush();
  expect(sent()).toEqual(ids(before, closure, next));
});

it.each([
  ['the store answers', results, {}],
  ['the store wants a sign-in', unauthorized, { closureStandstillMs: 30 * 60_000 }],
])('W27 Z17 a switched-off outbox sends nothing and does not wait on, while %s', async (_name, outcome, limits) => {
  const { before, closure, next } = await ledger(sale('s1'));
  let enabled = false;
  tracker.record(outcome, Date.now());
  const { sent } = await started({ isEnabled: () => enabled, ...limits });
  await tickThrough(40);
  expect(sent()).toEqual([]);
  enabled = true;
  await outbox.flush();
  tracker.record(outcome, Date.now());
  expect(sent()).toEqual(ids(before));
  await tickThrough(29);
  expect(sent()).toEqual(ids(before));
  await tickThrough(1);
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

it('W37b a requeue counts its command and sends it while the orders cannot be read; the usual backoff reads them again', async () => {
  const command = refusedCommand();
  await collection.bulkInsert([command, closing('b', 1, 's9')]);
  await orders.insert(sale('s9'));
  const { sent } = await started();
  const query = vi.spyOn(orders.storageInstance, 'query').mockRejectedValue(new Error('disk'));
  await expect(outbox.requeue()).resolves.toBe(1);
  await idle();
  query.mockRestore();
  expect(sent()).toEqual(ids(command));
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

/** Hands each read of the orders over after `after`, which gets its selector and may wait or throw. */
function onOrdersRead(after: (selector: string) => Promise<void> | void) {
  const query = orders.storageInstance.query.bind(orders.storageInstance);
  return vi.spyOn(orders.storageInstance, 'query').mockImplementation(async prepared => {
    const rows = await query(prepared);
    await after(JSON.stringify(prepared.query.selector));
    return rows;
  });
}
/** Ticks through `count` minutes, the tracker hearing `outcome` in each. */
const hearing = async (outcome: TransportOutcome, count: number) => {
  for (let i = 0; i < count; i++) { tracker.record(outcome, Date.now()); await minutes(1); }
};

type Route = NonNullable<OrderOutboxOptions['orderPay']>;
type Settled = Awaited<ReturnType<Route['settlePushed']>>;
/** `held` goes to the store by the order-pay route of a real order outbox, beside the register outbox. */
async function pushedSale(first: Settled) {
  const held = sale('s1');
  const commands = await ledger(held);
  let result = first;
  const orderPay: Route = { pushedRecordIds: async () => [held.id], settlePushed: async () => result, pushedSettled: async () => {}, attach: () => () => {} };
  orderOutbox = createOrderOutbox({ collection: orders, transport: { send: async () => results }, deviceId: 'till', random: () => 0.5,
    orderPay, backendNotFound: tracker });
  const saleStatus = async () => (await orders.storageInstance.findDocumentsById([held.id], false))[0].syncStatus;
  const saleAtReport: string[] = [];
  const { sent } = await started({}, async (batch, ...rest) => {
    if (batch.some(({ id }) => id === commands.closure.commandId)) saleAtReport.push(await saleStatus());
    return accepted(batch, ...rest);
  });
  orderOutbox.start();
  await idle();
  return { ...commands, sent, saleStatus, saleAtReport, settle: (next: Settled) => { result = next; } };
}

it.each([['Z5', 'network'], ['Z6', 'unauthorized']])('%s a pushed sale that only gets %s holds the report, which goes after it', async (_row, reason) => {
  const { before, closure, next, sent, saleAtReport, settle } = await pushedSale({ status: 'retry', reason });
  await tickThrough(45);
  expect(sent()).toEqual(ids(before));
  expect(state.closureWaitsForSales).toBe(1);
  settle({ status: 'applied', serverRefs: { orderId: '203', displayId: '#804', totalMinor: 1200 } });
  await tickThrough(2);
  expect(sent()).toEqual(ids(before, closure, next));
  expect(saleAtReport).toEqual(['applied']);
});

it('Z7 a pushed sale the store answers with a 503 holds the report for 30 minutes', async () => {
  const { before, closure, next, sent, saleStatus } = await pushedSale({ status: 'retry', reason: 'status_503' });
  await tickThrough(28);
  expect(sent()).toEqual(ids(before));
  await tickThrough(3);
  expect(sent()).toEqual(ids(before, closure, next));
  expect(await saleStatus()).toBe('pending');
});

it.each([
  ['Z8 only the requests of the sales fail as network', network, 24 * 60, {}],
  ['Z9 the store wants a sign-in all the time', unauthorized, 3 * 60, { closureStandstillMs: 3 * 3_600_000 }],
])('%s: the report goes at the limit of the standstill, not before', async (_name, outcome, limit, limits) => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started(limits);
  const others: RegisterCommand[] = [];
  for (let hour = 1; hour <= limit / 60; hour++) {
    await hearing(outcome, hour * 60 === limit ? 55 : 60);
    others.push(transition('b', hour, 's9'));
    await collection.insert(others.at(-1)!);
    await idle();
  }
  expect(sent()).toEqual(ids(before, ...others));
  expect(state.closureWaitsForSales).toBe(1);
  await hearing(outcome, 6);
  expect(sent()).toEqual(ids(before, ...others, closure, next));
}, 30_000);

it('Z10 the time out of reach does not count towards the 30 minutes', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  await tickThrough(20);
  await hearing(network, 60);
  tracker.record(results, Date.now());
  await tickThrough(9);
  expect(sent()).toEqual(ids(before));
  await tickThrough(1);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('Z11 a report that fails as network after the standstill is tried by the backoff, not held again', async () => {
  const closure = closing('a', 1, 's1');
  await collection.insert(closure);
  await orders.insert(sale('s1'));
  const { sent, send } = await started({ closureStandstillMs: 10 * 60_000 });
  for (let i = 0; i < 3; i++) send.mockResolvedValueOnce(network);
  await hearing(network, 9);
  expect(sent()).toEqual([]);
  await hearing(network, 1);
  expect(sent()).toEqual(ids(closure));
  const counts: Array<number | undefined> = [];
  outbox.state$.subscribe(({ closureWaitsForSales }) => counts.push(closureWaitsForSales));
  await minutes(1);
  expect(sent()).toEqual(ids(closure, closure, closure, closure));
  expect(new Set(counts)).toEqual(new Set([undefined]));
  expect(state.pending).toBe(0);
});

it('Z12 a till that slept 30 hours out of reach adds at most two ticks to the standstill', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started({ closureStandstillMs: 10 * 60_000 });
  await hearing(network, 5);
  vi.setSystemTime(Date.now() + 30 * 3_600_000);
  await hearing(network, 3); // Two for the first look after the sleep, then one each.
  expect(sent()).toEqual(ids(before));
  await hearing(network, 1);
  expect(sent()).toEqual(ids(before, closure, next));
});

it("Z13 orders that cannot be read hold their own register's report only", async () => {
  const { before, closure, next } = await ledger();
  const others = [transition('b', 1, 's9'), closing('b', 2, 's9'), opening('b', 3, 's10')];
  await collection.bulkInsert(others);
  const query = onOrdersRead(selector => { if (selector.includes('"s1"')) throw new Error('disk'); });
  const { sent } = await started();
  expect(sent()).toEqual(ids(before, ...others));
  expect(state).toMatchObject({ pending: 2, sending: false, lastRetryReason: 'error: disk' });
  query.mockRestore();
  await minutes(1);
  expect(sent()).toEqual(ids(before, ...others, closure, next));
});

it('Z14 with no orders readable each register sends what is before its report, and a retry is planned', async () => {
  const { before } = await ledger();
  const other = transition('b', 1, 's9');
  await collection.bulkInsert([other, closing('b', 2, 's9')]);
  vi.spyOn(orders.storageInstance, 'query').mockRejectedValue(new Error('disk'));
  const { sent } = await started();
  expect(sent()).toEqual(ids(before, other));
  expect(state.lastRetryReason).toMatch(/^error: /);
  expect(state.nextAttemptAt).toBeGreaterThan(Date.now());
});

it('Z15 a failed read of the orders after the first result still writes the second, and nothing is sent twice', async () => {
  const [first, second] = [transition('a', 1, 's1'), transition('a', 2, 's1')];
  await collection.bulkInsert([first, second, closing('a', 3, 's1')]);
  await orders.insert(sale('s1'));
  const { sent } = await started({}, async (batch, ...rest) => {
    vi.spyOn(orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
    return accepted(batch, ...rest);
  });
  const statuses = (await collection.storageInstance.findDocumentsById([first.key, second.key], false)).map(row => row.syncStatus);
  expect(statuses).toEqual(['applied', 'applied']);
  await minutes(1);
  expect(sent()).toEqual(ids(first, second));
  expect(state).toMatchObject({ pending: 1, closureWaitsForSales: 1 });
});

it('Z16 with the orders unreadable for ever the report still goes after 30 minutes, and the rest after it', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  vi.spyOn(orders.storageInstance, 'query').mockRejectedValue(new Error('disk'));
  const { sent } = await started();
  await tickThrough(28);
  expect(sent()).toEqual(ids(before));
  await tickThrough(4);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('Z16b a failed read of the orders at a tick starts a run, also after one that ended without a retry', async () => {
  await collection.insert(closing('a', 1, 's1'));
  const other = transition('b', 1, 's9');
  await collection.insert(other);
  await orders.insert(sale('s1'));
  const { sent } = await started({}, async () => refused);
  await tickThrough(2);
  expect(sent()).toEqual(ids(other));
  expect(state.nextAttemptAt).toBeUndefined();
  vi.spyOn(orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
  await tickThrough(1);
  expect(sent()).toEqual(ids(other, other));
});

it('Z18 an outbox stopped while it reads the orders again sends nothing', async () => {
  const held = sale('s1');
  const { before } = await ledger(held);
  const { sent } = await started();
  const { opened, release } = gate();
  let reads = 0;
  onOrdersRead(async selector => { if (selector.includes('"s1"')) { reads++; await opened; } });
  await answer(held);
  expect(reads).toBe(1);
  outbox.stop();
  release();
  await idle();
  await minutes(1);
  expect(sent()).toEqual(ids(before));
});

it('Z19 a clock set back after a network failure does not stop the wait', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  tracker.record(network, Date.now());
  vi.setSystemTime(Date.now() - 3 * 3_600_000);
  await tickThrough(28);
  expect(sent()).toEqual(ids(before));
  await tickThrough(4);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('Z20 one failed read of the commands at a tick does not end the wait', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  await tickThrough(10);
  const query = vi.spyOn(collection.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
  await tickThrough(18);
  expect(query.mock.results[0].type).toBe('return');
  expect(sent()).toEqual(ids(before));
  await tickThrough(4);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('Z21 an older read of the orders that ends last does not put its count back', async () => {
  const sales = [sale('s1'), sale('s1'), sale('s1')];
  await ledger(...sales);
  await started();
  const { opened, release } = gate();
  let reads = 0;
  onOrdersRead(async selector => { if (selector.includes('"s1"') && ++reads === 1) await opened; });
  await answer(sales[0]);
  expect([reads, state.closureWaitsForSales]).toEqual([1, 3]);
  await answer(sales[1]);
  expect([reads, state.closureWaitsForSales]).toEqual([2, 1]);
  release();
  await idle();
  expect(state.closureWaitsForSales).toBe(1);
});

it('Z22 the part of a tick before a stop is counted', async () => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started();
  await tickThrough(20);
  for (let i = 0; i < 2; i++) {
    await minutes(0.5);
    outbox.stop();
    outbox.start();
    await idle();
  }
  await tickThrough(8);
  expect(sent()).toEqual(ids(before));
  await tickThrough(1);
  expect(sent()).toEqual(ids(before, closure, next));
});

const HOUR = 3_600_000;
/** An instant `hours` after the start of the test, as a command stores it. */
const at = (hours: number) => new Date(epoch + hours * HOUR).toISOString();
/** A register's closing report made at `createdAt`, held by one sale, and its next opening. */
async function report(createdAt: string, registerId = 'a', session = 's1') {
  const closure = { ...closing(registerId, 1, session), createdAt };
  const next = opening(registerId, 2, `${session}-next`);
  const held = sale(session);
  await collection.bulkInsert([closure, next]);
  await orders.insert(held);
  return { closure, next, held };
}

it.each([
  ['R1 only the requests of the sales fail as network', network],
  ['R2 the store wants a sign-in for the sales', unauthorized],
])('%s: a till that is closed every night sends the report on the second day', async (_name, outcome) => {
  const { closure, next } = await report(at(0));
  const [first, second] = [transition('b', 1, 's9'), transition('b', 2, 's9')];
  const evening = await started();
  await hearing(outcome, 6 * 60);
  await collection.insert(first);
  await idle();
  await hearing(outcome, 6 * 60);
  expect(evening.sent()).toEqual(ids(first));
  outbox.stop();
  await minutes(12 * 60);

  tracker = createBackendNotFound();
  await collection.insert(second);
  const morning = await started();
  await hearing(outcome, 29);
  expect(morning.sent()).toEqual(ids(second));
  await hearing(outcome, 3);
  expect(morning.sent()).toEqual(ids(second, closure, next));
}, 30_000);

it('R3 a report of 3 days ago waits for sales answered 10 minutes after the start', async () => {
  const { closure, next, held } = await report(at(-72));
  const last = sale('s1');
  await orders.insert(last);
  const { sent } = await started();
  await tickThrough(10);
  await answer(held);
  expect(sent()).toEqual([]);
  await answer(last);
  expect(sent()).toEqual(ids(closure, next));
});

it('R4 a report of 3 days ago waits 30 minutes, answered and out of reach together', async () => {
  const { closure, next } = await report(at(-72));
  const { sent } = await started();
  await hearing(network, 15);
  await hearing(results, 14);
  expect(sent()).toEqual([]);
  await hearing(results, 2);
  expect(sent()).toEqual(ids(closure, next));
});

it.each([
  ['in the future', at(25)], // Still more than a day ahead when it is looked at.
  ['that cannot be read', 'yesterday'],
])('R5 a report made at a time %s is not old', async (_name, createdAt) => {
  const { closure, next } = await report(createdAt);
  const { sent } = await started();
  await hearing(network, 31);
  await hearing(results, 29);
  expect(sent()).toEqual([]);
  await hearing(results, 2);
  expect(sent()).toEqual(ids(closure, next));
});

it('R6 a report that has waited its 30 minutes goes when it is 24 hours old', async () => {
  const { closure, next } = await report(at(-23));
  const { sent } = await started();
  await hearing(network, 31);
  expect(sent()).toEqual([]);
  await hearing(network, 28);
  expect(sent()).toEqual([]);
  await hearing(network, 2);
  expect(sent()).toEqual(ids(closure, next));
});

it("R7 of two registers' reports only the old one goes", async () => {
  const old = await report(at(-72));
  const fresh = await report(at(0), 'b', 's9');
  const { sent } = await started();
  await hearing(network, 31);
  expect(sent()).toEqual(ids(old.closure, old.next));
  await answer(fresh.held);
  expect(sent()).toEqual(ids(old.closure, old.next, fresh.closure, fresh.next));
});

// Not so after a 403: there a failed read still starts a run (Z16b).
it('R8 parked by a 401, orders that cannot be read cause no more sends', async () => {
  await ledger(sale('s1'));
  const sends = async () => {
    tracker = createBackendNotFound();
    const { send } = await started({}, async () => unauthorized);
    await tickThrough(120);
    outbox.stop();
    return send.mock.calls.length;
  };
  const readable = await sends();
  vi.spyOn(orders.storageInstance, 'query').mockRejectedValue(new Error('disk'));
  expect(await sends()).toBe(readable);
});

it('R8b parked by a 401, the last holding sale answered still starts a run', async () => {
  const held = sale('s1');
  const { before, closure } = await ledger(held);
  const { sent } = await started({}, async () => unauthorized);
  await tickThrough(20);
  expect(state).toMatchObject({ authRequired: true, nextAttemptAt: undefined });
  expect(sent()).toEqual(ids(before, before, before));
  await answer(held);
  expect(sent().slice(3)).toContain(closure.commandId);
});

it('R9 a flush the store accepts after a 401 sends again, and the look at each minute starts runs again', async () => {
  const held = sale('s1');
  const { before, closure, next } = await ledger(held);
  const query = vi.spyOn(orders.storageInstance, 'query').mockRejectedValue(new Error('disk'));
  const { send, sent } = await started({}, async () => unauthorized);
  await tickThrough(20);
  expect(state).toMatchObject({ authRequired: true, nextAttemptAt: undefined });
  const parked = sent().length;
  query.mockRestore();
  send.mockImplementation(accepted);
  await outbox.flush();
  expect(sent().slice(parked)).toEqual(ids(before));
  expect(state).toMatchObject({ authRequired: false, lastRetryReason: undefined, nextAttemptAt: undefined });
  const broken = vi.spyOn(orders.storageInstance, 'query').mockRejectedValue(new Error('disk'));
  await tickThrough(1);
  expect(state.lastRetryReason).toBe('error: disk'); // Only a run plans a retry.
  broken.mockRestore();
  await answer(held);
  await tickThrough(1);
  expect(sent().slice(parked)).toEqual(ids(before, closure, next));
});

it('R10 orders that cannot be read at a tick start a run while the store accepts', async () => {
  const held = sale('s1');
  const { before, closure, next } = await ledger(held);
  const { sent } = await started();
  await tickThrough(2);
  expect(state).toMatchObject({ lastRetryReason: undefined, nextAttemptAt: undefined });
  const query = vi.spyOn(orders.storageInstance, 'query').mockRejectedValue(new Error('disk'));
  await tickThrough(1);
  expect(state.lastRetryReason).toBe('error: disk');
  expect(state.nextAttemptAt).toBeGreaterThan(Date.now());
  query.mockRestore();
  await answer(held);
  await tickThrough(1);
  expect(sent()).toEqual(ids(before, closure, next));
});

it('R11 a refused report put back waits up to 30 minutes again', async () => {
  const closure = closing('a', 1, 's1');
  await collection.insert(closure);
  await orders.insert(sale('s1'));
  const { send, sent } = await started();
  send.mockImplementationOnce(async batch => ({ kind: 'results',
    results: batch.map(({ id }) => ({ id, status: 'rejected', error: { code: 'unsupported_version', message: 'x' } })) }));
  await tickThrough(31);
  expect(sent()).toEqual(ids(closure));
  expect(state.rejected).toBe(1);
  await expect(outbox.requeue()).resolves.toBe(1);
  await tickThrough(29);
  expect(sent()).toEqual(ids(closure));
  await tickThrough(2);
  expect(sent()).toEqual(ids(closure, closure));
});

it.each([
  ['the store answers', results, {}],
  ['the store wants a sign-in', unauthorized, { closureStandstillMs: 30 * 60_000 }],
])('R12 a switch that throws sends nothing and does not wait on, while %s', async (_name, outcome, limits) => {
  const { closure, next } = await report(at(0));
  let broken = true;
  const { sent } = await started({ isEnabled: () => { if (broken) throw new Error('settings'); return true; }, ...limits });
  await hearing(outcome, 40);
  expect(sent()).toEqual([]);
  broken = false;
  await hearing(outcome, 29);
  expect(sent()).toEqual([]);
  await hearing(outcome, 2);
  expect(sent()).toEqual(ids(closure, next));
});

it("R13 a run whose second read of a register's orders fails does not send its report, and plans a retry", async () => {
  // An opening ends its batch, so the report is looked at in the pass after it.
  const [first, closure] = [opening('a', 1, 's1'), closing('a', 2, 's1')];
  await collection.bulkInsert([first, closure]);
  let reads: number | undefined; // Counted from the first answer.
  const { sent } = setup({}, async (batch, ...rest) => { reads ??= 0; return accepted(batch, ...rest); });
  await idle();
  // After the answer, at the start of the next pass, and before that pass sends.
  onOrdersRead(() => { if (reads !== undefined && ++reads === 3) throw new Error('disk'); });
  outbox.start();
  await idle();
  expect(reads).toBeGreaterThanOrEqual(3);
  expect(sent()).toEqual(ids(first));
  expect(state).toMatchObject({ pending: 1, lastRetryReason: 'error: disk' });
  expect(state.nextAttemptAt).toBeGreaterThan(Date.now());
  await minutes(1);
  expect(sent()).toEqual(ids(first, closure));
});

it.each([
  ['Q1', 0],
  ['Q1', 1],
  ['Q2', 2],
])('%s parked by a 401, the report goes at ten minutes with %i failed reads of the commands', async (_row, failures) => {
  const { before, closure, next } = await ledger(sale('s1'));
  const { sent } = await started({ closureStandstillMs: 10 * 60_000 }, async () => unauthorized);
  await tickThrough(2);
  expect(state).toMatchObject({ authRequired: true, nextAttemptAt: undefined });
  const query = vi.spyOn(collection.storageInstance, 'query');
  for (let i = 0; i < failures; i++) query.mockRejectedValueOnce(new Error('disk'));
  await tickThrough(7);
  expect(sent()).toEqual(ids(before, before, before));
  await tickThrough(1);
  expect(sent().slice(3)).toEqual(ids(before, closure, next));
});

it('Q3 stopped during a failed read while parked by a 401, the outbox leaves no timer and sends nothing more', async () => {
  const { before } = await ledger(sale('s1'));
  const { sent } = await started({ closureStandstillMs: 10 * 60_000 }, async () => unauthorized);
  await tickThrough(2);
  expect(state.authRequired).toBe(true);
  const { opened, release } = gate();
  const query = vi.spyOn(collection.storageInstance, 'query').mockImplementationOnce(async () => {
    await opened;
    throw new Error('disk');
  });
  await tickThrough(1);
  expect(query).toHaveBeenCalledOnce();
  outbox.stop();
  release();
  await idle();
  expect(vi.getTimerCount()).toBe(0);
  expect(sent()).toEqual(ids(before, before, before));
});

it.each(['Q4 asleep', 'Q7 stopped', 'Q8 switched off'])('%s for 26 hours, the report and next opening wait for the sale', async gap => {
  const { closure, next, held } = await report(at(0));
  let enabled = true;
  const { sent } = await started({ isEnabled: () => enabled });
  await hearing(network, 31);
  expect(sent()).toEqual([]);
  if (gap === 'Q4 asleep') vi.setSystemTime(Date.now() + 26 * HOUR);
  else if (gap === 'Q7 stopped') {
    outbox.stop();
    await minutes(26 * 60);
    outbox.start();
  } else {
    enabled = false;
    await tickThrough(26 * 60);
    expect(state.closureWaitsForSales).toBe(1);
    enabled = true;
  }
  tracker.record(results, Date.now());
  await outbox.flush();
  expect(sent()).toEqual([]);
  await tickThrough(5);
  expect(sent()).toEqual([]);
  await answer(held);
  expect(sent()).toEqual(ids(closure, next));
}, 30_000);

it('Q4 a sale answered before the first tick or flush after waking leaves the report waiting for the other sale', async () => {
  const { closure, next, held } = await report(at(0));
  const other = sale('s1');
  await orders.insert(other);
  const { sent } = await started();
  await hearing(network, 31);
  vi.setSystemTime(Date.now() + 26 * HOUR);
  tracker.record(results, Date.now());
  await answer(other);
  expect(state.closureWaitsForSales).toBe(1);
  expect(sent()).toEqual([]);
  await answer(held);
  expect(sent()).toEqual(ids(closure, next));
});

it.each([false, true])('Q5 the wait starts again after sleep when the sale stays pending (flush on wake: %s)', async flush => {
  const { closure, next } = await report(at(0));
  const { sent } = await started();
  await hearing(network, 31);
  vi.setSystemTime(Date.now() + 26 * HOUR);
  tracker.record(results, Date.now());
  if (flush) await outbox.flush();
  // The first count adds two ticks, either at wake or one minute later.
  await tickThrough(flush ? 27 : 28);
  expect(sent()).toEqual([]);
  if (flush) {
    await tickThrough(1);
    expect(sent()).toEqual(ids(closure, next));
  }
  await tickThrough(flush ? 3 : 1);
  expect(sent()).toEqual(ids(closure, next));
});

// The first look after the jump is a tick later, so 28 minutes is a gap of 29: the longest that does not start the wait again.
it.each([['Q6 a ten-minute jump', 10], ['Q6b a 28-minute jump', 28]] as const)('%s adds at most two ticks without restarting the wait of an old report', async (_name, jump) => {
  const { closure, next } = await report(at(-72));
  const { sent } = await started();
  await hearing(network, 20);
  vi.setSystemTime(Date.now() + jump * 60_000);
  await hearing(network, 8);
  expect(sent()).toEqual([]);
  await hearing(network, 1);
  expect(sent()).toEqual(ids(closure, next));
});

it('Q9 a report that waited 30 answered minutes and got a 503 goes on waking', async () => {
  const { closure, next } = await report(at(0));
  const { send, sent } = await started();
  send.mockResolvedValueOnce(busy);
  await tickThrough(30);
  expect(sent()).toEqual(ids(closure, next));
  expect(state.lastRetryReason).toBe('status_503');
  vi.setSystemTime(Date.now() + 26 * HOUR);
  await outbox.flush();
  expect(sent()).toEqual(ids(closure, next, closure, next));
});

it('Q10 setting the clock forward 25 hours restarts the combined wait, setting it back an hour does not', async () => {
  const { closure, next } = await report(at(0));
  const { sent } = await started();
  await hearing(network, 29);
  vi.setSystemTime(Date.now() + 25 * HOUR);
  await hearing(network, 1);
  expect(sent()).toEqual([]);
  await hearing(network, 27);
  expect(sent()).toEqual([]);
  vi.setSystemTime(Date.now() - HOUR);
  await hearing(network, 1); // No time counted on the tick that went backwards.
  expect(sent()).toEqual([]);
  await hearing(network, 1);
  expect(sent()).toEqual(ids(closure, next));
});

it.each([
  ['Z8 only the requests of the sales fail as network', network],
  ['Z9 the store wants a sign-in all the time', unauthorized],
])('Q11 %s: an unreadable creation time leaves the report waiting for the full standstill', async (_name, outcome) => {
  const { closure, next } = await report('yesterday');
  const { sent } = await started();
  await hearing(outcome, 24 * 60 - 1);
  expect(sent()).toEqual([]);
  expect(state.closureWaitsForSales).toBe(1);
  await hearing(outcome, 1);
  expect(sent()).toEqual(ids(closure, next));
}, 30_000);

it('a report as old as the configured standstill goes after 30 minutes on the two clocks together', async () => {
  const { closure, next } = await report(at(-1));
  const { sent } = await started({ closureStandstillMs: HOUR });
  await hearing(network, 29);
  expect(sent()).toEqual([]);
  await hearing(network, 1);
  expect(sent()).toEqual(ids(closure, next));
});

it('a failed read of the commands after a 403 starts a run even when the sales need a sign-in', async () => {
  const { before } = await ledger(sale('s1'));
  const { sent } = await started({}, async () => refused);
  expect(state.refused?.status).toBe(403);
  expect(sent()).toEqual(ids(before));
  tracker.record(unauthorized, Date.now());
  vi.spyOn(collection.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
  await tickThrough(1);
  expect(sent()).toEqual(ids(before, before));
});

/** Starts an outbox whose first run finds the sale of a waiting report itself, sends nothing, and fails its closing read after `before`. */
async function saleFoundByRun(before: () => Promise<void> = async () => {}) {
  const closure = closing('a', 1, 's1');
  const next = opening('a', 2, 's2');
  await collection.bulkInsert([closure, next]);
  const { sent, send } = setup();
  await idle();
  const seen: string[] = [];
  const query = collection.storageInstance.query.bind(collection.storageInstance);
  vi.spyOn(collection.storageInstance, 'query').mockImplementation(async prepared => {
    // Only a run reads one register's commands: after its first look at the sales, before its second.
    if (!seen.length && JSON.stringify(prepared.query.selector).includes('"registerId"')) {
      seen.push(`sale inserted, sending: ${state.sending}, waiting: ${state.closureWaitsForSales}`);
      await orders.insert(sale('s1'));
    } else if (seen.length === 1) {
      seen.push('closing read');
      await before();
      seen.push('failed');
      throw new Error('disk');
    }
    return query(prepared);
  });
  outbox.start();
  await idle();
  return { closure, next, sent, send, seen };
}
const foundThenFailed = ['sale inserted, sending: true, waiting: undefined', 'closing read', 'failed'];

it('Y1 a sale found by the run itself is waited for, also when the closing read of that run fails', async () => {
  const { closure, next, sent, seen } = await saleFoundByRun();
  expect(seen).toEqual(foundThenFailed);
  // The failed read never put `sending` back, and planned no retry.
  expect(state).toMatchObject({ sending: true, nextAttemptAt: undefined });
  expect(sent()).toEqual([]);
  expect(vi.getTimerCount()).toBe(1);
  await tickThrough(29);
  expect(sent()).toEqual([]);
  expect(state.closureWaitsForSales).toBe(1);
  await tickThrough(1);
  expect(sent()).toEqual(ids(closure, next));
});

it('Y2 stopped before that closing read fails, the outbox leaves no timer and sends nothing', async () => {
  const { opened, release } = gate();
  const { send, seen } = await saleFoundByRun(() => opened);
  expect(seen).toEqual(foundThenFailed.slice(0, 2));
  outbox.stop();
  release();
  await idle();
  expect(seen).toEqual(foundThenFailed);
  expect(vi.getTimerCount()).toBe(0);
  await tickThrough(40);
  expect(send).not.toHaveBeenCalled();
});

it('Y3 asleep for 45 minutes, a report that turned a day old meanwhile starts its short wait again', async () => {
  await report(at(-23));
  const { send } = await started();
  await hearing(network, 31);
  vi.setSystemTime(Date.now() + 45 * 60_000);
  await outbox.flush();
  expect(send).not.toHaveBeenCalled();
  await tickThrough(20);
  expect(send).not.toHaveBeenCalled();
  expect(state.closureWaitsForSales).toBe(1);
});

it('Y5 asleep for 45 minutes, one sale answered before anything is counted leaves the report waiting for the other', async () => {
  await report(at(-23));
  const other = sale('s1');
  await orders.insert(other);
  const { send } = await started();
  await hearing(network, 31);
  vi.setSystemTime(Date.now() + 45 * 60_000);
  tracker.record(results, Date.now());
  await answer(other);
  expect(send).not.toHaveBeenCalled();
  expect(state.closureWaitsForSales).toBe(1);
});

it('Y4 a report whose standstill was full before 26 hours of sleep is sent again, not held again', async () => {
  const closure = closing('a', 1, 's1');
  await collection.insert(closure);
  await orders.insert(sale('s1'));
  const { sent, send } = await started({ closureStandstillMs: 10 * 60_000 });
  send.mockResolvedValueOnce(network);
  await hearing(network, 10);
  expect(sent()).toEqual(ids(closure));
  const counts: Array<number | undefined> = [];
  outbox.state$.subscribe(({ closureWaitsForSales }) => counts.push(closureWaitsForSales));
  vi.setSystemTime(Date.now() + 26 * HOUR);
  await minutes(1);
  expect(sent()).toEqual(ids(closure, closure));
  expect(new Set(counts)).toEqual(new Set([undefined]));
  expect(state.pending).toBe(0);
});
