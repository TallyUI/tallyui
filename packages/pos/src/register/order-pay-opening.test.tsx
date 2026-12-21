import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, assert, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import type { OrderPayRecord } from '../order-pay/types';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { readFresh } from '../rxdb';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import {
  closeSession, openSession, RegisterOpeningCountBelowHeldError, stampSession, writeClosure,
  type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection,
} from './session-store';
import { takingsByMethod } from './expected';
import { RegisterHeldCashChangedError, RegisterSessionAlreadyOpenError, useRegisterSession } from './use-register-session';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection;
  closures: ClosureCollection; pos_orders: RxCollection<PosOrder>;
}>;
beforeEach(async () => {
  const created: RxDatabase = await createRxDatabase({
    name: `orderpay${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema },
  });
  await addPosOrderCollection(created);
  db = created as unknown as typeof db;
  await ensureRegister(db.register_sessions, 'web');
});
afterEach(async () => {
  cleanup();
  await db.remove();
});

const now = '2026-12-21T11:00:00Z';
const order: PosOrder = {
  id: 'local', saleId: 'sale', currency: 'EUR', createdAt: now, updatedAt: now,
  lines: [], payments: [], customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
  subtotalMinor: 1000, discountMinor: 0, taxMinor: 0, totalMinor: 1000,
  commandId: 'command', syncStatus: 'pending', serverRefs: { orderId: '42', totalMinor: 1000 },
};
const record: OrderPayRecord = {
  attemptId: 'attempt', saleId: 'sale', storeOrderId: '42', currency: 'EUR', paidAt: now,
  readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000, drawerMinor: 600,
  payments: [{ id: 'p1', method: 'cod', amountMinor: 600, drawer: true }, { id: 'p2', method: 'stripe', amountMinor: 400, drawer: false }],
};
const input = {
  registerId: 'register', storeKey: 'store', expectedFloatMinor: 10000, countedFloatMinor: 10000,
  openedBy: '7', businessDay: { year: 2026, month: 12, day: 21 },
};

async function close(sessionId: string, counted: number) {
  const session = await closeSession(db.register_sessions, sessionId, { counted: { cash: counted } });
  const orders = await readFresh(db.pos_orders, { selector: { $or: [{ sessionId }, { toCheckSessionId: sessionId }] } });
  return writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted,
    otherTenders: {}, movements: [], orders, softwareVersion: '1.0.0' });
}

function page(cash = 600, card = 0, registerId: string | null = 'register', sale = order) {
  const total = cash + card;
  const applied = applyOrderPayRecord({ ...sale, totalMinor: total, subtotalMinor: total, serverRefs: { orderId: '42', totalMinor: total } }, {
    ...record, drawerMinor: cash, paidMinor: total, readTotalMinor: total, storeTotalMinor: total,
    payments: [
      ...(cash ? [{ ...record.payments[0], amountMinor: cash }] : []),
      ...(card ? [{ ...record.payments[1], amountMinor: card }] : []),
    ],
  }, { registerId: registerId ?? undefined, openSessionId: sale.sessionId });
  assert(applied.kind === 'applied');
  return applied.order;
}

async function start(enabled = true) {
  const ready: number[] = [];
  const hook = renderHook(() => {
    const state = useRegisterSession({
      sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders, register: db.register_sessions,
      storeKey: 'store', registerId: 'register', enabled, actor: { id: '7', name: 'Pat' },
      timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
    });
    if (!state.loading) ready.push(state.heldCashMinor);
    return state;
  });
  expect(hook.result.current.heldCashMinor).toBe(0);
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  const open = async (countedFloatMinor: number, heldCashMinor?: number) => {
    await act(async () => {
      await hook.result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor, heldCashMinor });
    });
    await waitFor(() => expect(hook.result.current.session).toBeTruthy());
    return hook.result.current.session!;
  };
  return { ...hook, open, firstHeld: ready[0] };
}

it.each([
  { name: '1 page cash', cash: 600, card: 0, extra: 0, count: 10600 },
  { name: '3 page card', cash: 0, card: 1000, extra: 0, count: 10000 },
  { name: '4 cash and card', cash: 600, card: 400, extra: 0, count: 10600 },
  { name: '5 two cash sales', cash: 600, card: 0, extra: 300, count: 10900 },
  { name: '14 exact held count', cash: 600, card: 0, extra: 0, count: 600 },
])('$name', async ({ cash, card, extra, count }) => {
  const sale = page(cash, card);
  for (const leg of sale.payments) expect(leg.orderPayRegisterId).toBe('register');
  await db.pos_orders.insert(sale);
  if (extra) await db.pos_orders.insert({ ...page(extra), id: 'other', saleId: 'other' });
  const held = cash + extra;
  const { result, firstHeld, open, unmount } = await start();
  expect(firstHeld).toBe(held);
  const session = await open(count, held);
  const float = count - held;
  expect(session).toMatchObject({
    counted_float_minor: float, opening_variance_minor: float - 10000,
    opening_counted_minor: held ? count : null, opening_held_minor: held || null,
  });
  const ids = extra ? ['local', 'other'] : ['local'];
  await waitFor(() => expect(result.current.salesCount).toBe(ids.length));
  expect(result.current.heldCashMinor).toBe(0);
  expect(result.current.expected.cash).toBe(count);
  const booked = await readFresh(db.pos_orders, { selector: { sessionId: session.id } });
  if (card) expect(takingsByMethod(booked, session.id)['external:stripe']).toStrictEqual({ count: 1, amountMinor: card });
  unmount();
  const z = await close(session.id, count);
  expect(z.till_expected.cash).toBe(count);
  expect([...z.order_ids].sort()).toStrictEqual(ids);
  expect(z.toJSON().breakdowns.opening_float).toStrictEqual({
    expected_minor: 10000, counted_minor: float, variance_minor: float - 10000,
    ...(held > 0 && { drawer_count_minor: count, held_minor: held }),
  });
});

it('2 refuses a count below held cash', async () => {
  await db.pos_orders.insert(page());
  const { open, result } = await start();
  await expect(open(500, 600)).rejects.toBeInstanceOf(RegisterOpeningCountBelowHeldError);
  expect(await db.register_sessions.count().exec()).toBe(0);
  expect(result.current.heldCashMinor).toBe(600);
  expect((await db.pos_orders.findOne(order.id).exec(true)).sessionId).toBeUndefined();
});

it.each([{ name: '6 late cash', cash: 600 }, { name: '7 late card', cash: 0 }])('$name', async ({ cash }) => {
  const first = await openSession(db.register_sessions, input);
  const sale = page(cash, cash ? 0 : 1000, 'register', await stampSession(order, first.id, db.register_sessions));
  const frozen = (await close(first.id, 10000)).toMutableJSON(true);
  const { result, open, unmount } = await start();
  await act(async () => { await db.pos_orders.insert(sale); });
  const next = await open(10000 + cash, cash);
  expect(next.counted_float_minor).toBe(10000);
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  expect(result.current.expected.cash).toBe(10000 + cash);
  const booked = await db.pos_orders.findOne(order.id).exec(true);
  expect(booked.sessionId).toBe(next.id);
  expect(booked.lateSessionId).toBeUndefined();
  unmount();
  const z = await close(next.id, 10000 + cash);
  expect(z.till_expected.cash).toBe(10000 + cash);
  expect(z.order_ids).toStrictEqual([order.id]);
  expect((await db.closures.findOne(first.id).exec(true)).toMutableJSON(true)).toStrictEqual(frozen);
  expect((await readFresh(db.closures, { selector: {} })).flatMap((row) => row.order_ids)).toStrictEqual([order.id]);
});

it.each([
  { name: '8 sessions off', sale: page(600, 0, null) },
  { name: '9 another register', sale: page(600, 0, 'other') },
  { name: '12 late till sale', sale: { ...order, lateSessionId: 's0', payments: [{ id: 'till', method: 'cash' as const, amountMinor: 1000 }] } },
  { name: '13 already counted', sale: { ...page(), countedInClosureOf: 's0' } },
])('$name', async ({ sale }) => {
  const before = (await db.pos_orders.insert(sale)).toMutableJSON(true);
  const { firstHeld, open } = await start();
  expect(firstHeld).toBe(0);
  expect((await open(10000)).counted_float_minor).toBe(10000);
  expect((await db.pos_orders.findOne(order.id).exec(true)).toMutableJSON(true)).toStrictEqual(before);
});

it.each([0, 600])('10 held cash changed from %i', async (shown) => {
  if (shown) await db.pos_orders.insert(page());
  const { result, open, firstHeld } = await start();
  expect(firstHeld).toBe(shown);
  await act(async () => { await db.pos_orders.insert({ ...page(shown ? 300 : 600), id: 'other' }); });
  await expect(open(10000, shown || undefined)).rejects.toBeInstanceOf(RegisterHeldCashChangedError);
  expect(await db.register_sessions.count().exec()).toBe(0);
  await waitFor(() => expect(result.current.heldCashMinor).toBe(shown ? 900 : 600));
});

it('11 repairs an interrupted opening once', async () => {
  await db.pos_orders.insert(page());
  const off = await start(false);
  expect(off.firstHeld).toBe(0);
  off.unmount();
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10600, heldCashMinor: 600 });
  const first = await start();
  await waitFor(() => expect(first.result.current.expected.cash).toBe(10600));
  first.unmount();
  const booked = (await db.pos_orders.findOne(order.id).exec(true)).toMutableJSON(true);
  expect(booked.sessionId).toBe(row.id);
  const second = await start();
  await waitFor(() => expect(second.result.current.expected.cash).toBe(10600));
  second.unmount();
  expect((await db.pos_orders.findOne(order.id).exec(true)).toMutableJSON(true)).toStrictEqual(booked);
  const z = await close(row.id, 10600);
  expect(z.order_ids).toStrictEqual([order.id]);
  expect(z.till_expected.cash).toBe(10600);
});

it.each([
  { name: '1 leaves late cash in the counted float', held: 0 },
  { name: '3 leaves late cash waiting when booked page cash uses all held cash', held: 600 },
])('start $name', async ({ held }) => {
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10600, heldCashMinor: held });
  if (held) await db.pos_orders.insert({ ...page(), id: 'booked', saleId: 'booked', sessionId: row.id });
  const before = (await db.pos_orders.insert({ ...page(), lateSessionId: 'closed' })).toMutableJSON(true);
  const { result, open } = await start();
  await expect(open(10600)).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
  expect((await db.pos_orders.findOne(order.id).exec(true)).toMutableJSON(true)).toStrictEqual(before);
  expect(result.current.expected.cash).toBe(10600);
});

it.each([
  { name: '2 books late cash covered by held cash', held: 600, sale: { ...page(), lateSessionId: 'closed' }, expected: 10600 },
  { name: '5 books non-late cash without held cash', held: 0, sale: page(), expected: 10600 },
  { name: '6 books a late gateway sale without held cash', held: 0, sale: { ...page(0, 1000), lateSessionId: 'closed' }, expected: 10000 },
])('start $name', async ({ held, sale, expected }) => {
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10000 + held, heldCashMinor: held });
  await db.pos_orders.insert(sale);
  const { result } = await start();
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  const booked = await db.pos_orders.findOne(order.id).exec(true);
  expect(booked.sessionId).toBe(row.id);
  expect(booked.lateSessionId).toBeUndefined();
  expect(result.current.expected.cash).toBe(expected);
});

it('start 4 books non-late cash before late cash stored first', async () => {
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10900, heldCashMinor: 900 });
  await db.pos_orders.insert({ ...page(300), id: 'first', saleId: 'first', lateSessionId: 'closed' });
  await db.pos_orders.insert(page());
  const writes: string[] = [];
  db.pos_orders.preSave((sale) => { writes.push(sale.id); }, false);
  const { result } = await start();
  await waitFor(() => expect(result.current.salesCount).toBe(2));
  expect(writes).toStrictEqual([order.id, 'first']);
  const booked = await readFresh(db.pos_orders, { selector: { sessionId: row.id } });
  expect(booked.map((sale) => sale.id).sort()).toStrictEqual(['first', order.id]);
  for (const sale of booked) expect(sale.lateSessionId).toBeUndefined();
  expect(result.current.expected.cash).toBe(10900);
});

const lateOther = { ...page(), id: 'other', saleId: 'other', lateSessionId: 'closed' };
it.each([
  { name: '8 books one of two late sales when held cash covers one', other: lateOther, sale: { ...page(), lateSessionId: 'closed' } },
  { name: '9 leaves late cash waiting when this repair booked the held cash', other: lateOther, sale: page() },
])('start $name', async ({ other, sale }) => {
  // 6.00 is held; the other 6.00 is already in the counted float.
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 11200, heldCashMinor: 600 });
  await db.pos_orders.bulkInsert([other, sale]);
  const { result, open } = await start();
  await expect(open(11200)).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  expect(await readFresh(db.pos_orders, { selector: { sessionId: row.id } })).toHaveLength(1);
  if (!sale.lateSessionId) expect((await db.pos_orders.findOne('other').exec(true)).sessionId).toBeUndefined();
  expect(result.current.expected.cash).toBe(11200);
});

it('start 10 books covered late cash whatever cash the till took', async () => {
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10600, heldCashMinor: 600 });
  await db.pos_orders.insert({ ...order, id: 'till', saleId: 'till', sessionId: row.id,
    payments: [{ id: 'till-cash', method: 'cash', amountMinor: 1000 }] });
  await db.pos_orders.insert({ ...page(), lateSessionId: 'closed' });
  const { result } = await start();
  await waitFor(() => expect(result.current.salesCount).toBe(2));
  expect((await db.pos_orders.findOne(order.id).exec(true)).sessionId).toBe(row.id);
  expect(result.current.expected.cash).toBe(11600);
});

it('start 7 books a failed opening write once on remount', async () => {
  const before = (await db.pos_orders.insert(page())).toMutableJSON(true);
  let attempts = 0;
  db.pos_orders.preSave(() => {
    attempts += 1;
    if (attempts === 1) throw new Error('booking failed');
  }, false);
  const first = await start();
  const row = await first.open(10600, 600);
  expect(row.opening_held_minor).toBe(600);
  expect(attempts).toBe(1);
  expect((await db.pos_orders.findOne(order.id).exec(true)).toMutableJSON(true)).toStrictEqual(before);
  first.unmount();
  const { result } = await start();
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  expect(attempts).toBe(2);
  expect((await db.pos_orders.findOne(order.id).exec(true)).sessionId).toBe(row.id);
  expect(result.current.expected.cash).toBe(10600);
});
