// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { cashReturnId } from './cash-return-id';
import { movementCommand, reconcileRegisterCommands, registerCommandCollection, type RegisterCommandCollection } from './register-commands';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type CashMovement, type RegisterSession } from './schemas';
import {
  closeSession, findCashReturn, openSession, recordCashReturn, recordMovement, voidMovement, writeClosure,
  RegisterMovementAmountError, RegisterMovementLinkedError, RegisterMovementReasonError, RegisterMovementStrandedError,
  RegisterSessionClosedError, type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection,
} from './session-store';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection;
  closures: ClosureCollection; register_commands: RegisterCommandCollection;
  pos_orders: RxCollection<PosOrder>;
}>;
const saleId = 'sale';
const paymentId = 'leg-1';
const first = cashReturnId(paymentId, 0);
const second = cashReturnId(paymentId, 1);
const registerId = 'register';
const storeKey = 'store';
const cash = { amountMinor: 400, reason: 'Cancelled', actor: '7' };
let takenIn: string;
let b: string;

const open = () => openSession(db.register_sessions, {
  registerId, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7',
  businessDay: { year: 2026, month: 9, day: 16 },
});
const close = (id: string) => closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
const freeze = (session: RegisterSession, movements: CashMovement[] = []) => writeClosure({
  closures: db.closures, register: db.register_sessions, storeKey, session, counted: 10000, otherTenders: {},
  movements, orders: [], softwareVersion: '1.0.0',
  liveLegs: session.id === takenIn ? [{ id: paymentId, sessionId: takenIn, method: 'cash', amountMinor: 400 }] : [],
});
const record = (overrides: Partial<Parameters<typeof recordCashReturn>[5]> = {}, orders: RxCollection<PosOrder> | null = db.pos_orders) =>
  recordCashReturn(db.register_sessions, db.cash_movements, db.closures, db.register_commands, orders,
    { ...cash, saleId, paymentId, takenIn, sessionId: b, ...overrides });
const rows = () => db.cash_movements.find().exec();
const reconcile = () => reconcileRegisterCommands({
  commands: db.register_commands, sessions: db.register_sessions, movements: db.cash_movements,
  closures: db.closures, host: db.register_sessions, storeKey, registerId,
});

beforeEach(async () => {
  db = await createRxDatabase({
    name: 'returns' + Math.random().toString(36).slice(2), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
  });
  await db.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, register_commands: registerCommandCollection(),
    pos_orders: posOrderCollection(),
  });
  await ensureRegister(db.register_sessions, 'web');
  takenIn = (await open()).id;
  await freeze(await close(takenIn));
  b = (await open()).id;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.remove();
});

it('A1 records one paid-out in B', async () => {
  const row = { id: first, type: 'paid_out', session_id: b, amountMinor: 400, reason: cash.reason, created_by: cash.actor };
  expect(await record()).toMatchObject({ isNew: true, row });
  expect(await rows()).toMatchObject([row]);
});

it('A2 freezes the return in the expected cash and movement ids', async () => {
  await record();
  const closure = await freeze(await close(b), await rows());
  expect(closure.expected.cash).toBe(9600);
  expect(closure.till_expected.cash).toBe(9600);
  expect(closure.movement_ids).toEqual([first]);
});

it('M1c ignores another payment of the same amount', async () => {
  expect(await record({ paymentId: 'other' })).toBe('nothing_to_record');
  expect(await rows()).toEqual([]);
});

const at = '2026-12-17T10:00:00Z';
const storeOrder = (saleId: string, id: string, {
  orderId = 'order', sessionId = takenIn, syncStatus = 'pending', method = 'cash', takenAt = at,
}: { orderId?: string; sessionId?: string; syncStatus?: PosOrder['syncStatus']; method?: 'cash' | 'external'; takenAt?: string | null } = {}) => db.pos_orders.insert({
  id: orderId, saleId, currency: 'EUR', createdAt: at, updatedAt: at, sessionId,
  lines: [], payments: [{
    id, method, ...(method === 'external' ? { methodId: 'card' } : {}), amountMinor: 400,
    ...(takenAt === null ? {} : { takenAt }), sessionId: takenIn,
  }],
  customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
  subtotalMinor: 400, discountMinor: 0, taxMinor: 0, totalMinor: 400, commandId: orderId, syncStatus,
});

it.each([['F1', false], ['F2', true]] as const)('%s keeps cash held by a pending order (listed %s)', async (_, listed) => {
  if (!listed) await db.closures.findOne(takenIn).incrementalPatch({ breakdowns: { held_payments: [] } });
  await storeOrder(saleId, paymentId);
  expect(await record()).toBe('sale_finished');
  expect(await rows()).toEqual([]);
});

it.each([
  ['F3', saleId, 'other-payment'], ['F4', 'other-sale', paymentId],
])('%s records when the order holds a different sale or payment (%s, %s)', async (_, sale, payment) => {
  await storeOrder(sale, payment);
  expect(await record()).toMatchObject({ isNew: true, row: { id: first } });
  expect(await rows()).toMatchObject([{ id: first }]);
});

it('F5 finds an existing pay-out before checking the finished order', async () => {
  expect(await record()).toMatchObject({ isNew: true });
  await storeOrder(saleId, paymentId);
  expect(await record()).toMatchObject({ isNew: false, row: { id: first } });
  expect(await rows()).toMatchObject([{ id: first }]);
});

it('F6 records listed cash while orders load', async () => {
  expect(await record({}, null)).toMatchObject({ isNew: true, row: { id: first } });
  expect(await rows()).toMatchObject([{ id: first }]);
});

it('F7 leaves an empty list unproven while orders load', async () => {
  await db.closures.findOne(takenIn).incrementalPatch({ breakdowns: { held_payments: [] } });
  expect(await record({}, null)).toBe('unproven');
  expect(await rows()).toEqual([]);
});

it('F8 leaves cash taken after an older closure unproven while orders load', async () => {
  await db.closures.findOne(takenIn).incrementalPatch({ breakdowns: {}, closed_at: at });
  expect(await record({ takenAt: '2026-12-17T10:00:01Z' }, null)).toBe('unproven');
  expect(await rows()).toEqual([]);
});

const legacyId = '1798156818096-7';
const later = '2026-12-17T10:00:01Z';

it.each([
  ['G1', { held_payments: [] }], ['G2', {}],
] as const)('%s keeps cash held by time when the closure does not list it', async (_, breakdowns) => {
  await db.closures.findOne(takenIn).incrementalPatch({ breakdowns, closed_at: later });
  await storeOrder(saleId, 'other');
  expect(await record({ paymentId: legacyId, takenAt: at })).toBe('sale_finished');
  expect(await rows()).toEqual([]);
});

describe('listed cash from an older draft', () => {
  beforeEach(async () => {
    const held = { clientPaymentId: legacyId, method: 'cash', amountMinor: 400 };
    await db.closures.findOne(takenIn).incrementalPatch({ breakdowns: { held_payments: [held] } });
  });

  it.each([
    ['G3', 'cash', later, { takenAt: at }],
    ['G4', 'external', at, { takenAt: at }],
    ['G5', 'cash', null, {}],
  ] as const)('%s records when the stored %s payment does not match', async (_, method, takenAt, input) => {
    await storeOrder(saleId, 'other', { method, takenAt });
    const id = cashReturnId(legacyId, 0);
    expect(await record({ paymentId: legacyId, ...input })).toMatchObject({ isNew: true, row: { id } });
    expect(await rows()).toMatchObject([{ id, type: 'paid_out' }]);
  });

  it('G6 keeps cash held by id in an order made in another session', async () => {
    await storeOrder(saleId, legacyId, { sessionId: b, takenAt: later });
    expect(await record({ paymentId: legacyId, takenAt: at })).toBe('sale_finished');
    expect(await rows()).toEqual([]);
  });

  it('G7 keeps cash held by a rejected order', async () => {
    await storeOrder(saleId, legacyId, { syncStatus: 'rejected' });
    expect(await record({ paymentId: legacyId, takenAt: at })).toBe('sale_finished');
    expect(await rows()).toEqual([]);
  });

  it('G8 keeps cash held only by the second order of the sale', async () => {
    await storeOrder(saleId, 'other', { orderId: 'order-1', takenAt: later });
    await storeOrder(saleId, 'another', { orderId: 'order-2' });
    expect(await record({ paymentId: legacyId, takenAt: at })).toBe('sale_finished');
    expect(await rows()).toEqual([]);
  });
  it('G9 keeps cash that the finished sale names as a card since (#3618)', async () => {
    const order = await storeOrder(saleId, 'other', { method: 'external' });
    await order.incrementalPatch({ payments: order.toMutableJSON().payments.map((payment) =>
      ({ ...payment, correctedFrom: [{ method: 'cash' as const, by: '7', at: later, storePaymentId: 'store-one' }] })) });
    expect(await record({ paymentId: legacyId, takenAt: at })).toBe('sale_finished');
    expect(await rows()).toEqual([]);
  });
  it('G10 hands back cash of the time a card was taken, though the finished sale names that card as cash since', async () => {
    const order = await storeOrder(saleId, 'other');
    await order.incrementalPatch({ payments: order.toMutableJSON().payments.map((payment) =>
      ({ ...payment, correctedFrom: [{ method: 'external' as const, methodId: 'card', by: '7', at: later, storePaymentId: 'store-one' }] })) });
    expect(await record({ paymentId: legacyId, takenAt: at })).not.toBe('sale_finished');
  });
});

it('T6 an empty list rules out even cash taken before close', async () => {
  await db.closures.findOne(takenIn).incrementalPatch({ breakdowns: { held_payments: [] }, closed_at: at });
  expect(await record({ takenAt: '2026-12-17T09:59:59Z' })).toBe('nothing_to_record');
  expect(await rows()).toEqual([]);
});

it.each([
  ['M1d', '2026-12-17T09:59:59Z'], ['M1e', '2026-12-17T10:00:01Z'],
  ['M1f', undefined], ['M1f', '2026-12-17T10:00:00Z'],
] as const)('%s checks an older closure against takenAt %s', async (row, takenAt) => {
  await db.closures.findOne(takenIn).incrementalPatch({ breakdowns: {}, closed_at: '2026-12-17T10:00:00Z' });
  const answer = await record({ takenAt });
  if (row === 'M1e') {
    expect(answer).toBe('nothing_to_record');
    expect(await rows()).toEqual([]);
  } else {
    expect(answer).toMatchObject({ isNew: true, row: { id: first } });
    expect(await rows()).toHaveLength(1);
  }
});

it('M1g finds a recorded return before checking the list of held payments', async () => {
  await recordMovement(db.register_sessions, db.cash_movements, db.closures, { ...cash, sessionId: b, type: 'paid_out', id: first });
  await db.closures.findOne(takenIn).incrementalPatch({ breakdowns: { held_payments: [] } });
  expect(await record()).toMatchObject({ isNew: false, row: { id: first } });
  expect(await rows()).toHaveLength(1);
});

it('A3 refuses a payment from this session', async () => {
  expect(await record({ takenIn: b })).toBe('same_session');
  expect(await rows()).toEqual([]);
});

it.each(['open', 'counting', 'conflict'] as const)('A4 refuses a payment from a %s session', async (status) => {
  const other = await open();
  await other.incrementalPatch({ status });
  expect(await record({ takenIn: other.id })).toBe('still_open');
  expect(await rows()).toEqual([]);
});

it.each(['missing', 'superseded', 'abandoned'] as const)('A5 refuses a %s session', async (status) => {
  const id = status === 'missing' ? 'missing' : (await (await open()).incrementalPatch({ status })).id;
  expect(await record({ takenIn: id })).toBe('unknown_session');
  expect(await rows()).toEqual([]);
});

function duringInsert(run: () => Promise<void>) {
  const insert = db.cash_movements.insert.bind(db.cash_movements);
  vi.spyOn(db.cash_movements, 'insert').mockImplementationOnce(async (input) => {
    const row = await insert(input);
    await run();
    return row;
  });
}

it.each([['A8', false], ['A9', true]] as const)('%s removes an uncounted insert and records in C (command %s)', async (_, sent) => {
  duringInsert(async () => {
    if (sent) expect(await reconcile()).toContain('movement.record:' + first);
    await freeze(await close(b));
  });
  await expect(record()).rejects.toBeInstanceOf(RegisterSessionClosedError);
  expect(await rows()).toEqual([]);
  const sessionId = (await open()).id;
  const id = sent ? second : first;
  expect(await record({ sessionId })).toMatchObject({ isNew: true, row: { id, session_id: sessionId } });
  expect(await rows()).toMatchObject([{ id, session_id: sessionId }]);
  if (sent) expect(await reconcile()).toContain('movement.record:' + second);
});

it.each([true, false])('A10 waits for the closure of a stranded row (counted %s)', async (counted) => {
  duringInsert(async () => { await close(b); });
  await expect(record()).rejects.toBeInstanceOf(RegisterMovementStrandedError);
  const sessionId = (await open()).id;
  expect(await record({ sessionId })).toBe('unproven');
  expect(await rows()).toMatchObject([{ id: first }]);
  await freeze(await db.register_sessions.findOne(b).exec(true), counted ? await rows() : []);
  expect(await record({ sessionId })).toMatchObject({
    isNew: !counted, row: { id: counted ? first : second, session_id: counted ? b : sessionId },
  });
  expect(await rows()).toHaveLength(counted ? 1 : 2);
});

it('A11 waits for the original session closure', async () => {
  const other = await close((await open()).id);
  expect(await record({ takenIn: other.id })).toBe('closing');
  expect(await rows()).toEqual([]);
});

it('B1 reports the existing row on a second call', async () => {
  await record();
  expect(await record()).toMatchObject({ isNew: false, row: { id: first } });
  expect(await rows()).toHaveLength(1);
});

it('B2 finds the counted row in B after opening C', async () => {
  await record();
  await freeze(await close(b), await rows());
  expect(await record({ sessionId: (await open()).id })).toMatchObject({ isNew: false, row: { id: first } });
  expect(await rows()).toMatchObject([{ session_id: b }]);
});

it('B3 resolves concurrent inserts to the same row', async () => {
  const insert = vi.spyOn(db.cash_movements, 'insert');
  const results = await Promise.all([record(), record()]);
  expect(insert).toHaveBeenCalledTimes(2);
  expect(results).toEqual(expect.arrayContaining([true, false].map((isNew) =>
    expect.objectContaining({ isNew, row: expect.objectContaining({ id: first }) }))));
  expect(await rows()).toHaveLength(1);
});

it('a conflict without a recorded winner is unproven', async () => {
  vi.spyOn(db.cash_movements, 'insert').mockRejectedValueOnce({ code: 'CONFLICT' });
  expect(await record()).toBe('unproven');
  expect(await rows()).toEqual([]);
});

it.each(['superseded', 'abandoned'] as const)('B4 keeps the cash out when B is %s', async (status) => {
  await record();
  await db.register_sessions.findOne(b).incrementalPatch({ status });
  expect(await record({ sessionId: (await open()).id })).toMatchObject({ isNew: false, row: { id: first } });
  expect(await rows()).toHaveLength(1);
});

it('E1 refuses Undo before claiming the return and still voids an ordinary paid-out', async () => {
  await record();
  const [before] = await rows();
  const undo = (id: string) => voidMovement(db.register_sessions, db.cash_movements, id, '7', db.closures);
  await expect(undo(first)).rejects.toBeInstanceOf(RegisterMovementLinkedError);
  expect((await rows()).map((row) => row.revision)).toEqual([before.revision]);
  const ordinary = await recordMovement(db.register_sessions, db.cash_movements, db.closures, { ...cash, sessionId: b, type: 'paid_out' });
  expect(await undo(ordinary.id)).toMatchObject({ type: 'void', voids: ordinary.id });
});

it('E3 sends the ordinary version 1 paid-out command shape', async () => {
  await record();
  const ordinary = await recordMovement(db.register_sessions, db.cash_movements, db.closures, { ...cash, sessionId: b, type: 'paid_out' });
  const command = movementCommand(await db.cash_movements.findOne(first).exec(true));
  const other = movementCommand(ordinary);
  expect(command.version).toBe(1);
  expect(Object.keys(command).sort()).toEqual(Object.keys(other).sort());
  expect(Object.keys(command.payload).sort()).toEqual(Object.keys(other.payload).sort());
});

it.each([
  { amountMinor: 0 }, { amountMinor: -1 }, { amountMinor: 0.5 }, { reason: '' }, { reason: 'x'.repeat(501) },
])('E5 preserves movement validation errors (%#)', async (invalid) => {
  await expect(record(invalid)).rejects.toBeInstanceOf('reason' in invalid ? RegisterMovementReasonError : RegisterMovementAmountError);
  expect(await rows()).toEqual([]);
});

it('skips voided attempts and leaves exhaustion unproven', async () => {
  const find = () => findCashReturn(db.cash_movements, db.register_sessions, db.closures, undefined, paymentId);
  for (let attempt = 0; attempt < 16; attempt++) {
    expect(await find()).toEqual({ state: 'free', attempt });
    await db.cash_movements.insert({
      id: cashReturnId(paymentId, attempt), session_id: b, type: 'paid_out', amountMinor: 400,
      reason: cash.reason, created_at_gmt: new Date().toISOString(), voided_by: crypto.randomUUID(),
    });
  }
  expect(await find()).toEqual({ state: 'unproven' });
  expect(await record()).toBe('unproven');
});
