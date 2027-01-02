// @vitest-environment node
// Both real outboxes with one shared PaymentSessions: when a payment taken in session s1, on a sale finished in s2, names s1 to the store.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { RegisterCommandEnvelope } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { markOtherSession } from '../pos-order/other-session';
import { registerCommandCollection, type RegisterCommand } from '../register/register-commands';
import { registerSessionCreator, type RegisterSession } from '../register/schemas';
import { createBackendNotFound, type BackendNotFound } from './backend-not-found';
import { createOrderOutbox, type OrderOutbox, type OrderOutboxOptions } from './order-outbox';
import { createPaymentSessions, type PaymentSessions } from './payment-sessions';
import { createRegisterOutbox, type RegisterOutbox, type RegisterOutboxOptions } from './register-outbox';
import type { TransportOutcome } from './types';

type OrderBatch = Parameters<OrderOutboxOptions['transport']['send']>[0];
const epoch = Date.parse('2027-01-01T10:00:00.000Z');
const network = { kind: 'retry', reason: 'network' } as const;
const lost = { kind: 'retry', reason: 'timeout' } as const;
const refusal = { code: 'invalid_payload', message: 'Refused' };

let db: RxDatabase;
let commands: RxCollection<RegisterCommand>;
let sessions: RxCollection<RegisterSession>;
let orders: RxCollection<PosOrder>;
let tracker: BackendNotFound;
let declared: boolean;
let shared: PaymentSessions;
let registerOutbox: RegisterOutbox | undefined;
let orderOutbox: OrderOutbox | undefined;
let releases: Array<() => void>;
/** What reached the store, in order: `sale`, or a register command's type and session. */
let log: string[];
let saleBatches: OrderBatch[];
let answerSale: () => TransportOutcome | Promise<TransportOutcome> | undefined;
let answerRegister: (batch: RegisterCommandEnvelope[]) => TransportOutcome | undefined;

const applied = (batch: readonly { id: string }[]): TransportOutcome =>
  ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' as const })) });
const idle = async () => { for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0); };
const minutes = async (count: number) => { await vi.advanceTimersByTimeAsync(count * 60_000); await idle(); };
function gate<T>() {
  let release = (_value: T) => {};
  const opened = new Promise<T>((resolve) => { release = resolve; });
  return { opened, release };
}

function command(type: RegisterCommand['type'], key: string, registerId: string, seq: number, sessionId: string,
  patch: Partial<RegisterCommand>): RegisterCommand {
  return { key, registerId, seq, commandId: uuidv7(), type, version: 1, payload: { sessionId, registerId }, syncStatus: 'pending',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...patch };
}
const opening = (sessionId = 's1', registerId = 'a', patch: Partial<RegisterCommand> = { syncStatus: 'applied' }) =>
  command('register.session.open', `session.open:${sessionId}`, registerId, 1, sessionId, patch);
const closing = (sessionId = 's1', registerId = 'a', patch: Partial<RegisterCommand> = {}) =>
  command('register.closure.submit', `closure.submit:closure-${sessionId}`, registerId, 2, sessionId, patch);
const session = (status: RegisterSession['status'] = 'open', id = 's1', register_id = 'a'): RegisterSession =>
  ({ id, register_id, status, opened_at_gmt: new Date(epoch).toISOString(), counted_float_minor: 10000 });

/** A 12.00 sale finished in s2: 5.00 cash taken in s1 (or what `taken` says), the rest in s2. */
function sale(taken: Array<[sessionId: string, amountMinor: number]> = [['s1', 500]]): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  for (const [sessionId, amountMinor] of taken) builder.addPayment({ method: 'cash', amountMinor, sessionId });
  builder.addPayment({ method: 'cash', amountMinor: 1200 - taken.reduce((sum, [, amount]) => sum + amount, 0), sessionId: 's2' });
  return markOtherSession({ ...finalizeOrder(builder.getSnapshot(), { recordId: uuidv7(), now: new Date(epoch) }), sessionId: 's2' });
}
/** The whole `payments` array as it goes, each payment naming a session only where `named` has one. */
const wire = (order: PosOrder, ...named: Array<string | undefined>) => order.payments.map(({ id, amountMinor }, index) => ({
  clientPaymentId: id, method: 'cash', amountMinor, tenderedMinor: amountMinor, changeMinor: 0,
  ...(named[index] ? { sessionId: named[index] } : {}) }));
const sentPayments = () => saleBatches.map(([envelope]) => envelope.payload.payments);

function startRegister(overrides: Partial<RegisterOutboxOptions> = {}) {
  registerOutbox = createRegisterOutbox({ collection: commands, sessions, deviceId: 'till', random: () => 0.5, backendNotFound: tracker,
    closureWaitsForSales: { orders, backendNotFound: tracker }, paymentSessions: shared, transport: { send: async (batch) => {
      log = [...log, ...batch.map(({ type, payload }) => `${type} ${payload.sessionId}`)];
      return answerRegister(batch) ?? applied(batch);
    } }, ...overrides });
  registerOutbox.start();
  return idle();
}
function startOrders(overrides: Partial<OrderOutboxOptions> = {}) {
  orderOutbox = createOrderOutbox({ collection: orders, deviceId: 'till', random: () => 0.5, backendNotFound: tracker, paymentSessions: shared,
    transport: { send: async (batch) => {
      saleBatches = [...saleBatches, structuredClone(batch)];
      log = [...log, 'sale'];
      return await answerSale() ?? { kind: 'results', results: batch.map(({ id }) =>
        ({ id, status: 'applied' as const, serverRefs: { orderId: `store-${id}`, totalMinor: 1200 } })) };
    } }, ...overrides });
  orderOutbox.start();
  return idle();
}
/** The till closes the session: its row, and its closing command. */
async function close(sessionId = 's1', registerId = 'a') {
  await (await sessions.findOne(sessionId).exec())!.incrementalPatch({ status: 'closed' });
  await commands.insert(closing(sessionId, registerId));
  await idle();
}
const report = 'register.closure.submit s1';

beforeEach(async () => {
  db = await createRxDatabase({ name: `paymentsessions${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  ({ register_commands: commands, pos_orders: orders, register_sessions: sessions } = await db.addCollections({
    register_commands: registerCommandCollection(), pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() }));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(epoch);
  tracker = createBackendNotFound();
  declared = true;
  shared = createPaymentSessions({ isDeclared: () => declared });
  releases = [];
  log = [];
  saleBatches = [];
  answerSale = () => undefined;
  answerRegister = () => undefined;
});

afterEach(async () => {
  registerOutbox?.stop();
  orderOutbox?.stop();
  registerOutbox = orderOutbox = undefined;
  releases.forEach((release) => release());
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
});

describe('which state lets a payment name its session', () => {
  /** Sends the sale with the order outbox started last, and expects its payments to name these sessions. */
  async function expectNamed(order: PosOrder, ...named: Array<string | undefined>) {
    await orders.insert(order);
    await startOrders();
    expect(sentPayments()).toEqual([wire(order, ...named)]);
  }

  it.each(['open', 'counting'] as const)('row 2: a session that is %s and whose opening was applied is named', async (status) => {
    await commands.insert(opening());
    await sessions.insert(session(status));
    await startRegister();
    await expectNamed(sale(), 's1');
  });

  it('row 2: a session whose opening still waits is named', async () => {
    answerRegister = () => network;
    await commands.insert(opening('s1', 'a', {}));
    await sessions.insert(session());
    await startRegister();
    await expectNamed(sale(), 's1');
  });

  it('row 3: a session whose opening was refused is not named', async () => {
    await commands.insert(opening('s1', 'a', { syncStatus: 'rejected', error: refusal }));
    await sessions.insert(session());
    await startRegister();
    await expectNamed(sale());
  });

  it('row 4: a session this till did not open is not named', async () => {
    await sessions.insert(session());
    await startRegister();
    await expectNamed(sale());
  });

  it.each(['superseded', 'conflict', 'abandoned'] as const)('row 5: a session that is %s is not named', async (status) => {
    await commands.insert(opening());
    await sessions.insert(session(status));
    await startRegister();
    await expectNamed(sale());
  });

  it('row 6: a closed session with no closing command here is not named', async () => {
    await commands.insert(opening());
    await sessions.insert(session('closed'));
    await startRegister();
    await expectNamed(sale());
  });

  it('row 7: a closed session whose closing command was written after the start and never sent is named', async () => {
    let enabled = true;
    await commands.insert(opening());
    await sessions.insert(session());
    await startRegister({ isEnabled: () => enabled });
    enabled = false;
    await close();
    await expectNamed(sale(), 's1');
    expect(log).toEqual(['sale']);
  });

  it.each(['pending', 'applied', 'rejected'] as const)('row 8: a session whose closing command was there at the start, %s, is not named', async (syncStatus) => {
    await commands.bulkInsert([opening(), closing('s1', 'a', { syncStatus, ...(syncStatus === 'rejected' ? { error: refusal } : {}) })]);
    await sessions.insert(session('closed'));
    await startRegister({ isEnabled: () => false });
    await expectNamed(sale());
    expect(log).toEqual(['sale']);
  });

  it.each<[string, (batch: RegisterCommandEnvelope[]) => TransportOutcome]>([
    ['applied', applied],
    ['refused', ([{ id }]) => ({ kind: 'results', results: [{ id, status: 'rejected', error: refusal }] })],
    ['not answered', () => network],
  ])('row 9: a session whose closing command was sent once and %s is not named', async (_name, answer) => {
    answerRegister = answer;
    await commands.insert(opening());
    await sessions.insert(session());
    await startRegister();
    await close();
    expect(log).toEqual([report]);
    await expectNamed(sale());
  });

  it.each<[string, () => Promise<void> | void]>([
    ['was never started', () => {}],
    ['was stopped', async () => { await startRegister(); registerOutbox!.stop(); }],
    ['has no sessions collection', () => startRegister({ sessions: undefined })],
    ['is not given the shared object', () => startRegister({ paymentSessions: undefined })],
  ])('row 10: no session is named when the register outbox %s', async (_name, start) => {
    await commands.insert(opening());
    await sessions.insert(session());
    await start();
    await expectNamed(sale());
  });

  it.each(['session', 'opening', 'start list'])('row 14: a failed read of the %s names no session, and the sale still goes', async (read) => {
    const failed = async () => { throw new Error('no read'); };
    await commands.insert(opening());
    await sessions.insert(session());
    if (read === 'start list') {
      const spy = vi.spyOn(commands.storageInstance, 'query').mockImplementation(failed);
      await startRegister();
      spy.mockRestore();
    } else {
      await startRegister();
      vi.spyOn((read === 'session' ? sessions : commands).storageInstance, 'findDocumentsById').mockImplementation(failed);
    }
    await expectNamed(sale());
  });

  it('two registers: only the session that is not reported is named', async () => {
    await commands.bulkInsert([opening(), opening('s3', 'b')]);
    await sessions.bulkInsert([session(), session('open', 's3', 'b')]);
    await startRegister();
    await close();
    expect(log).toEqual([report]);
    await expectNamed(sale([['s1', 300], ['s3', 200]]), undefined, 's3');
  });

  it('a capability that comes on after the report went does not name its session', async () => {
    declared = false;
    await commands.insert(opening());
    await sessions.insert(session());
    await startRegister();
    await close();
    declared = true;
    await expectNamed(sale());
  });
});

describe('the closing report and a sale that holds a payment of its session', () => {
  let order: PosOrder;
  beforeEach(async () => {
    order = sale();
    await commands.insert(opening());
    await sessions.insert(session());
    await orders.insert(order);
  });
  /** Both limits of the closing report's wait are two minutes, online or not. */
  const shortWait = { closureWaitMs: 2 * 60_000, closureStandstillMs: 2 * 60_000 };

  it('the session closes while the sale is queued: the sale goes first and names it, then the report', async () => {
    await startRegister();
    await close();
    expect(log).toEqual([]);
    await startOrders();
    expect(sentPayments()).toEqual([wire(order, 's1')]);
    expect(log).toEqual(['sale', report]);
  });

  // The same sale without a `storeOrderId` holds the report back: the test above.
  it('a pending sale of a store order does not hold the report back: an order.update never names another session', async () => {
    await (await orders.findOne(order.id).exec())!.incrementalPatch({ storeOrderId: '77', baseRevision: `sha256:${'1'.repeat(64)}` });
    await startRegister();
    await close();
    expect(log).toEqual([report]);
    expect((await orders.storageInstance.findDocumentsById([order.id], false))[0]).toMatchObject({ syncStatus: 'pending', storeOrderId: '77' });
  });

  it('the wait runs out while the store cannot be reached for the sale: the report goes, then the sale without the session', async () => {
    let online = false;
    answerSale = () => online ? undefined : network;
    await startRegister(shortWait);
    await close();
    await startOrders();
    expect(sentPayments()).toEqual([wire(order, 's1')]);
    expect(log).not.toContain(report);
    await minutes(4);
    expect(log).toContain(report);
    online = true;
    await minutes(3);
    expect(sentPayments().at(-1)).toEqual(wire(order));
    expect(log.lastIndexOf('sale')).toBeGreaterThan(log.indexOf(report));
    expect((await orders.storageInstance.findDocumentsById([order.id], false))[0].syncStatus).toBe('applied');
  });

  it('the wait runs out while a batch that names the session has no answer: the report goes only after that answer', async () => {
    const { opened, release } = gate<TransportOutcome>();
    releases = [() => release(network)];
    answerSale = () => opened;
    await startRegister(shortWait);
    await close();
    await startOrders({ initialBackoffMs: 60 * 60_000, maxBackoffMs: 60 * 60_000 });
    await minutes(10);
    expect(sentPayments()).toEqual([wire(order, 's1')]);
    expect(log).toEqual(['sale']);
    release(lost);
    await idle();
    expect(log).toEqual(['sale', report]);
  });

  it('a lost first answer, then the report: the second attempt has the same command id and no session', async () => {
    answerSale = () => saleBatches.length === 1 ? lost : undefined;
    await startRegister(shortWait);
    await close();
    await startOrders({ initialBackoffMs: 10 * 60_000, maxBackoffMs: 10 * 60_000 });
    await minutes(4);
    expect(log).toEqual(['sale', report]);
    await minutes(10);
    expect(log).toEqual(['sale', report, 'sale']);
    // No store version is given here, so the version is the lowest one. Naming S1, or not, moves it on neither attempt.
    expect(saleBatches.map(([{ id, version }]) => [id, version])).toEqual([[order.commandId, 1], [order.commandId, 1]]);
    expect(sentPayments()).toEqual([wire(order, 's1'), wire(order)]);
  });

  it.each<[string, () => TransportOutcome]>([
    ['the store took it', () => ({ kind: 'results', results: saleBatches[0]!.map(({ id }) =>
      ({ id, status: 'applied' as const, serverRefs: { orderId: `store-${id}`, totalMinor: 1200 } })) })],
    ['the answer was lost', () => lost],
  ])('the store stops declaring the capability while a batch that names the session is under way: the report waits for it, %s', async (_name, answer) => {
    const { opened, release } = gate<TransportOutcome>();
    releases = [() => release(network)];
    answerSale = () => opened;
    await startRegister(shortWait);
    await startOrders({ initialBackoffMs: 60 * 60_000, maxBackoffMs: 60 * 60_000 });
    expect(sentPayments()).toEqual([wire(order, 's1')]);
    declared = false;
    await close();
    await minutes(10);
    expect(log).toEqual(['sale']);
    release(answer());
    await idle();
    expect(log).toEqual(['sale', report]);
  });

  it('a sale finished with no session goes first and names the session, then the report', async () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 500, sessionId: 's1' });
    builder.addPayment({ method: 'cash', amountMinor: 700 });
    const noSession = markOtherSession(finalizeOrder(builder.getSnapshot(), { recordId: uuidv7(), now: new Date(epoch) }));
    expect(noSession.sessionId).toBeUndefined();
    await (await orders.findOne(order.id).exec())!.remove();
    await orders.insert(noSession);
    await startRegister();
    await close();
    expect(log).toEqual([]);
    await startOrders();
    expect(sentPayments()).toEqual([wire(noSession, 's1')]);
    expect(log).toEqual(['sale', report]);
  });

  it('with the object in the register outbox only, the report waits for the sale, which names no session', async () => {
    await startRegister();
    await close();
    expect(log).toEqual([]);
    await startOrders({ paymentSessions: undefined });
    expect(sentPayments()).toEqual([wire(order)]);
    expect(log).toEqual(['sale', report]);
  });

  it('without the capability the report does not wait for the sale', async () => {
    declared = false;
    await startRegister();
    await close();
    expect(log).toEqual([report]);
  });

  it('without the capability the envelope is the same with and without the shared object', async () => {
    declared = false;
    await startRegister();
    for (const paymentSessions of [shared, undefined]) {
      await startOrders({ paymentSessions });
      orderOutbox!.stop();
      await (await orders.findOne(order.id).exec())!.remove();
      if (paymentSessions) await orders.insert(order);
    }
    const [[withIt], [withoutIt]] = saleBatches;
    expect(withIt.payload.payments).toEqual(wire(order));
    expect(withIt).toEqual(withoutIt);
    expect(JSON.stringify(withIt)).toBe(JSON.stringify(withoutIt));
  });
});
