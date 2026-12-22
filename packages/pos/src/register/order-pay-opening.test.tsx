import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { applyOrderPayRecord, isHeldOrderPay } from '../order-pay/apply-record';
import type { OrderPayRecord } from '../order-pay/types';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { readFresh } from '../rxdb';
import { registerFactsLogger } from './facts';
import { registerCommandCollection, registerCommandsLogger, type RegisterCommandCollection } from './register-commands';
import { ensureRegister, readRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import {
  closeSession, openSession, RegisterOpeningCountBelowHeldError, RegisterPageSaleNotBookedError, stampSession, writeClosure,
  type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection,
} from './session-store';
import { takingsByMethod } from './expected';
import { RegisterApprovalRequiredError, RegisterHeldCashChangedError, RegisterSessionAlreadyOpenError, useRegisterSession, type UseRegisterSessionOptions } from './use-register-session';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection;
  closures: ClosureCollection; pos_orders: RxCollection<PosOrder>;
  register_commands: RegisterCommandCollection;
}>;
beforeEach(async () => {
  const created: RxDatabase = await createRxDatabase({
    name: `orderpay${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema },
    register_commands: registerCommandCollection(),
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

async function close(sessionId: string, counted: number, leftOut: typeof closedWithout = []) {
  const session = await closeSession(db.register_sessions, sessionId, { counted: { cash: counted }, closedWithout: leftOut });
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

async function start(enabled = true, currency?: string, varianceThreshold?: number,
  options: Pick<UseRegisterSessionOptions, 'commands' | 'capabilities' | 'labels'> = {}) {
  const ready: number[] = [];
  const hook = renderHook(() => {
    const state = useRegisterSession({
      sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders, register: db.register_sessions,
      storeKey: 'store', registerId: 'register', enabled, currency, varianceThreshold, actor: { id: '7', name: 'Pat' },
      timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
      ...options,
    });
    if (!state.loading) ready.push(state.heldCashMinor);
    return state;
  });
  expect(hook.result.current.heldCashMinor).toBe(0);
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  const open = async (countedFloatMinor: number, heldCashMinor?: number, acceptBelowHeld?: boolean) => {
    await act(async () => {
      await hook.result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor, heldCashMinor, acceptBelowHeld });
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
  expect(session.opening_held_order_ids).toStrictEqual(held ? ids : null);
  await waitFor(() => expect(result.current.salesCount).toBe(ids.length));
  expect(result.current.heldCashMinor).toBe(0);
  expect(result.current.expected.cash).toBe(count);
  const booked = await readFresh(db.pos_orders, { selector: { sessionId: session.id } });
  if (card) expect(takingsByMethod(booked, session.id)['external:stripe']).toStrictEqual({ count: 1, amountMinor: card });
  unmount();
  const z = await close(session.id, count);
  expect(z.till_expected.cash).toBe(count);
  expect([...z.order_ids].sort()).toStrictEqual(ids);
  if (held) expect(z.toJSON().breakdowns.payment_methods).toMatchObject({ cash: { sales_minor: held } });
  expect(z.toJSON().breakdowns.opening_float).toStrictEqual({
    expected_minor: 10000, counted_minor: float, variance_minor: float - 10000,
    ...(held > 0 && { drawer_count_minor: count, held_minor: held }),
  });
});

it('8 key books a page card sale on the next Z without changing the float or cash variance', async () => {
  await db.pos_orders.insert(page(0, 1000));
  const { result, open, unmount } = await start();
  const session = await open(10000, 0);
  expect(session.counted_float_minor).toBe(10000);
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  unmount();
  const z = (await close(session.id, 10000)).toJSON();
  expect(z.till_expected.cash).toBe(10000);
  expect(z.expected.cash).toBe(10000);
  expect(z.variance.cash).toBe(0);
  expect(z.breakdowns.payment_methods).toStrictEqual({ 'external:stripe': { sales_minor: 1000, refunds_minor: 0, name: 'stripe' } });
  expect(z.period_sales_total_minor).toBe(1000);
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
  expect(next.opening_held_order_ids).toStrictEqual(cash ? [order.id] : null);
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
  const row = await open(10000);
  expect(row.counted_float_minor).toBe(10000);
  expect(row.opening_held_order_ids).toBeNull();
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

const held = { cashMinor: 600, orderIds: [order.id] };
const cancelled = { storeSettlement: { kind: 'cancel', state: 'done', attemptId: 'a', at: now } } as const;

const waitMessage = "A sale paid on the store's page could not be added to this session. Wait a moment, then close again.";
const leaveOutMessage = "A sale of EUR 6.00 (store order 42), paid on the store's page, cannot be added to this session. You can close the register without it.";
const candidate = { saleId: 'local', storeOrderId: '42', amountMinor: 600, cashMinor: 600, currency: 'EUR' };
const otherCandidate = { saleId: 'other', amountMinor: 300, cashMinor: 300, currency: 'EUR' };
const leaveOut = [{ saleId: 'local', amountMinor: 600 }] as const;
const closedWithout = [{ sale_id: 'local', store_order_id: '42', amount_minor: 600, cash_minor: 600, currency: 'EUR' }];
const counted = { cash: 10600 };

it.each([
  { name: 'V1 still held', extra: 0, leftOut: closedWithout, expected: 600 },
  { name: 'V3 another sale after close', extra: 300, leftOut: closedWithout, expected: 600 },
  { name: 'V4 only a sale after close', extra: 300, leftOut: [], expected: 0 },
])('$name', async ({ extra, leftOut, expected }) => {
  const row = await openSession(db.register_sessions, input);
  if (leftOut.length) await db.pos_orders.insert(page());
  await close(row.id, leftOut.length ? 10600 : 10000, leftOut);
  if (extra) await db.pos_orders.insert({ ...page(extra), id: 'other', saleId: 'other' });
  const { result } = await start(true, 'EUR');
  expect(result.current.heldCashMinor).toBe(expected + extra);
  expect(result.current.lastCountHeldCashMinor).toBe(expected);
});

it('V5 the sale was cancelled after close', async () => {
  const row = await openSession(db.register_sessions, input);
  const sale = await db.pos_orders.insert(page());
  await close(row.id, 10600, closedWithout);
  await sale.incrementalPatch(cancelled);
  const { result } = await start(true, 'EUR');
  expect(result.current.lastCountHeldCashMinor).toBe(0);
});

it('V7 the sale was paid by card only', async () => {
  const row = await openSession(db.register_sessions, input);
  await db.pos_orders.insert(page(0, 600));
  await close(row.id, 10600, [{ ...closedWithout[0], cash_minor: 0 }]);
  const { result } = await start(true, 'EUR');
  expect(result.current.lastCountHeldCashMinor).toBe(0);
});

it('V9 only the older closure left the sale out', async () => {
  await db.pos_orders.insert(page());
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const first = await openSession(db.register_sessions, input);
    await close(first.id, 10600, closedWithout);
    vi.setSystemTime(Date.now() + 1000);
    const next = await openSession(db.register_sessions, input);
    await close(next.id, 10000);
  } finally {
    vi.useRealTimers();
  }
  const { result } = await start(true, 'EUR');
  expect(result.current.lastClosure?.counted.cash).toBe(10000);
  expect(result.current.heldCashMinor).toBe(600);
  expect(result.current.lastCountHeldCashMinor).toBe(0);
});

it('V10 no closure', async () => {
  await db.pos_orders.insert(page());
  const { result } = await start(true, 'EUR');
  expect(result.current.lastCountHeldCashMinor).toBe(0);
});

it.each(['missing', 'junk'])('V11 %s held_out_sales', async (value) => {
  const row = await openSession(db.register_sessions, input);
  const closure = await close(row.id, 10600);
  if (value === 'junk') await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, held_out_sales: 'junk' } });
  await db.pos_orders.insert(page());
  const { result } = await start(true, 'EUR');
  expect(result.current.heldCashMinor).toBe(600);
  expect(result.current.lastCountHeldCashMinor).toBe(0);
});

it('V12 the sale is in another currency', async () => {
  const row = await openSession(db.register_sessions, input);
  await db.pos_orders.insert({ ...page(), currency: 'USD' });
  await close(row.id, 10600, [{ ...closedWithout[0], currency: 'USD' }]);
  const { result } = await start(true, 'EUR');
  expect(result.current.lastCountHeldCashMinor).toBe(0);
});

it.each([
  { name: 'V13 another held sale replaces the cancelled sale for the same cash', change: 'sale', omit: false },
  { name: 'V14 a newer closure counts the same cash and leaves nothing out', change: 'closure', omit: false },
  { name: 'V15 unchanged left-out cash opens with zero variance', change: null, omit: false },
  { name: 'V16 omitted left-out cash is not checked', change: null, omit: true },
])('$name', async ({ change, omit }) => {
  const first = await openSession(db.register_sessions, input);
  const sale = await db.pos_orders.insert(page());
  await close(first.id, 10600, closedWithout);
  const { result } = await start(true, 'EUR');
  const { actions, heldCashMinor, lastClosure, lastCountHeldCashMinor } = result.current;
  expect(heldCashMinor).toBe(600);
  expect(lastCountHeldCashMinor).toBe(600);
  const figures = {
    expectedFloatMinor: lastClosure!.counted.cash - lastCountHeldCashMinor, countedFloatMinor: 10600, heldCashMinor,
    ...(!omit && { lastCountHeldCashMinor }),
  };
  await act(async () => {
    if (change === 'sale') {
      await sale.incrementalPatch(cancelled);
      await db.pos_orders.insert({ ...page(), id: 'other', saleId: 'other' });
    } else if (change === 'closure') {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(Date.now() + 1000);
        const next = await openSession(db.register_sessions, input);
        await close(next.id, 10600);
      } finally {
        vi.useRealTimers();
      }
    }
    if (change) {
      const before = await db.register_sessions.count().exec();
      await expect(actions.openSession(figures)).rejects.toBeInstanceOf(RegisterHeldCashChangedError);
      expect(await db.register_sessions.count().exec()).toBe(before);
    } else {
      const row = await actions.openSession(figures);
      expect(row).toMatchObject({ expected_float_minor: 10000, opening_variance_minor: 0 });
    }
  });
});

it('1 held out names the order and amount from the fifth failed booking onward', async () => {
  await db.pos_orders.insert(page());
  db.pos_orders.preSave(() => { throw new Error('booking failed'); }, false);
  const { result, open } = await start();
  const row = await open(10600, 600);
  for (let attempt = 2; attempt <= 6; attempt++) {
    await act(async () => {
      await expect(result.current.actions.closeSession({ counted: { cash: 10600 } })).rejects.toMatchObject({
        name: 'RegisterPageSaleNotBookedError', message: attempt < 5 ? waitMessage : leaveOutMessage,
        sales: attempt < 5 ? undefined : [candidate],
      });
    });
  }
  await expect(result.current.actions.closureVariance({ cash: 10600 })).rejects.toMatchObject({ message: leaveOutMessage });
  expect(await db.closures.count().exec()).toBe(0);
  expect((await db.register_sessions.findOne(row.id).exec(true)).status).toEqual('open');
});

it('2 held out remembers failures across remounts and shows both amounts without exposing a local id', async () => {
  await db.pos_orders.insert(page());
  const { serverRefs: _refs, ...other } = page(300);
  await db.pos_orders.insert({ ...other, id: 'other', saleId: 'other' });
  db.pos_orders.preSave(() => { throw new Error('booking failed'); }, false);
  const first = await start();
  await first.open(10900, 900);
  for (let attempt = 2; attempt <= 4; attempt++) {
    await act(async () => {
      await expect(first.result.current.actions.closeSession({ counted: { cash: 10900 } })).rejects.toMatchObject({ message: waitMessage });
    });
  }
  first.unmount();
  const { result } = await start();
  await act(async () => {
    const refusal = result.current.actions.closeSession({ counted: { cash: 10900 } });
    await expect(refusal).rejects.toMatchObject({
      message: "2 sales paid on the store's page cannot be added to this session: EUR 6.00 (store order 42), EUR 3.00. You can close the register without them.",
      sales: [candidate, otherCandidate],
    });
    await expect(refusal).rejects.not.toHaveProperty('sales.1.storeOrderId');
  });
});

async function atFailureLimit(options: { threshold?: number; low?: boolean; gateway?: number; second?: boolean }
  & Pick<UseRegisterSessionOptions, 'commands' | 'capabilities'> = {}) {
  await db.pos_orders.insert(page(600, options.gateway));
  if (options.second) {
    const { serverRefs: _refs, ...other } = page(300);
    await db.pos_orders.insert({ ...other, id: 'other', saleId: 'other' });
  }
  let failing = true;
  db.pos_orders.preSave(() => {
    if (failing) throw new Error('booking failed');
  }, false);
  const hook = await start(true, undefined, options.threshold, { commands: options.commands, capabilities: options.capabilities });
  const cash = options.second ? 900 : 600;
  const count = options.low ? 500 : 10000 + cash;
  const row = await hook.open(count, cash, options.low);
  await act(async () => {
    for (let attempt = 2; attempt <= 5; attempt++) {
      await expect(hook.result.current.actions.closeSession({ counted: { cash: count } })).rejects.toBeInstanceOf(RegisterPageSaleNotBookedError);
    }
  });
  return { ...hook, row, recover: () => { failing = false; } };
}

it('3 held out closes without counting the sale and records who confirmed it', async () => {
  const { result, row } = await atFailureLimit();
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted, leaveOut });
    const session = await db.register_sessions.findOne(row.id).exec(true);
    expect(session.status).toBe('closed');
    expect(session.toJSON().closed_without).toStrictEqual(closedWithout);
    expect(z.expected.cash).toBe(10000);
    expect(z.till_expected.cash).toBe(10000);
    expect(z.variance.cash).toBe(600);
    expect(z.order_ids).toStrictEqual([]);
    expect(z.period_sales_total_minor).toBe(0);
    expect(z.toJSON().breakdowns).not.toHaveProperty('held_cash_not_in_sales');
    expect(z.toJSON().breakdowns).not.toHaveProperty('variance_note');
    expect(z.toJSON().breakdowns.held_out_sales).toStrictEqual([{
      ...closedWithout[0], reason: 'not_booked', confirmed_by: '7', confirmed_by_name: 'Pat', confirmed_at: session.closed_at_gmt,
    }]);
  });
  expect((await db.pos_orders.findOne('local').exec(true)).sessionId).toBeUndefined();
});

it('4 held out books exactly once at the next opening and leaves the first Z unchanged', async () => {
  const first = await atFailureLimit();
  await act(async () => { await first.result.current.actions.closeSession({ counted, leaveOut }); });
  const frozen = (await db.closures.findOne(first.row.id).exec(true)).toMutableJSON(true);
  first.unmount();
  first.recover();
  const next = await start();
  expect(next.firstHeld).toBe(600);
  const session = await next.open(10600, 600);
  expect(session.counted_float_minor).toBe(10000);
  expect((await db.pos_orders.findOne('local').exec(true)).sessionId).toBe(session.id);
  await act(async () => {
    const z = await next.result.current.actions.closeSession({ counted });
    expect(z.expected.cash).toBe(10600);
    expect(z.variance.cash).toBe(0);
    expect(z.order_ids).toStrictEqual(['local']);
  });
  const closures = await readFresh(db.closures, { selector: {} });
  expect(closures).toHaveLength(2);
  expect(closures.flatMap((z) => z.order_ids)).toStrictEqual(['local']);
  expect(closures.reduce((total, z) => total + z.period_sales_total_minor, 0)).toBe(600);
  expect((await db.closures.findOne(first.row.id).exec(true)).toMutableJSON(true)).toStrictEqual(frozen);
});

it('5 held out refuses an early confirmation', async () => {
  await db.pos_orders.insert(page());
  db.pos_orders.preSave(() => { throw new Error('booking failed'); }, false);
  const { result, open } = await start();
  const row = await open(10600, 600);
  await act(async () => {
    await expect(result.current.actions.closeSession({ counted, leaveOut })).rejects.toMatchObject({
      name: 'RegisterPageSaleNotBookedError', message: waitMessage, sales: undefined,
    });
  });
  expect(await db.closures.count().exec()).toBe(0);
  expect((await db.register_sessions.findOne(row.id).exec(true)).status).toBe('open');
});

it('6 held out refuses a different id, changed amount or empty confirmation', async () => {
  const { result, row } = await atFailureLimit();
  for (const list of [[{ saleId: 'other', amountMinor: 600 }], [{ saleId: 'local', amountMinor: 601 }], []]) {
    await act(async () => {
      await expect(result.current.actions.closeSession({ counted, leaveOut: list })).rejects.toMatchObject({
        name: 'RegisterPageSaleNotBookedError', sales: [candidate],
      });
    });
    expect(await db.closures.count().exec()).toBe(0);
    expect((await db.register_sessions.findOne(row.id).exec(true)).status).toBe('open');
  }
});

it('7 held out refuses confirmation of only one of two sales', async () => {
  const { result, row } = await atFailureLimit({ second: true });
  await act(async () => {
    await expect(result.current.actions.closeSession({ counted: { cash: 10900 }, leaveOut })).rejects.toMatchObject({
      name: 'RegisterPageSaleNotBookedError', sales: [candidate, otherCandidate],
    });
  });
  expect(await db.closures.count().exec()).toBe(0);
  expect((await db.register_sessions.findOne(row.id).exec(true)).status).toBe('open');
});

it('8 held out books a recovered sale on the confirming try', async () => {
  const { result, recover } = await atFailureLimit();
  recover();
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted, leaveOut });
    expect(z.expected.cash).toBe(10600);
    expect(z.variance.cash).toBe(0);
    expect(z.order_ids).toStrictEqual(['local']);
    expect(z.period_sales_total_minor).toBe(600);
    expect(z.toJSON().breakdowns).not.toHaveProperty('held_out_sales');
  });
});

it('9 held out needs approval even below the variance threshold', async () => {
  const { result, row } = await atFailureLimit({ threshold: 100000 });
  await act(async () => {
    await expect(result.current.actions.closeSession({ counted, leaveOut })).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
  });
  expect(await db.closures.count().exec()).toBe(0);
  expect((await db.register_sessions.findOne(row.id).exec(true)).status).toBe('open');
});

it('10 held out records the approving manager as the confirmer', async () => {
  const { result } = await atFailureLimit({ threshold: 100000 });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted, leaveOut, approvedBy: 'manager', approvedByName: 'Manager' });
    expect(z.toJSON().breakdowns.held_out_sales).toMatchObject([{ confirmed_by: 'manager', confirmed_by_name: 'Manager' }]);
  });
});

it('held out closes with an approver alone within the threshold after the store took the open; over it the proof is still asked', async () => {
  const { result, row } = await atFailureLimit({
    commands: db.register_commands, capabilities: { orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 100000 } },
  });
  const key = `session.open:${row.id}`;
  await waitFor(async () => expect(await db.register_commands.findOne(key).exec()).not.toBeNull());
  await (await db.register_commands.findOne(key).exec(true)).incrementalPatch({ syncStatus: 'applied' });
  await waitFor(() => expect(result.current.liveAtStore).toBe(true));
  await act(async () => {
    await expect(result.current.actions.closeSession({ counted, leaveOut })).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
    await expect(result.current.actions.closeSession({ counted: { cash: 300000 }, leaveOut, approvedBy: 'manager' }))
      .rejects.toBeInstanceOf(RegisterApprovalRequiredError);
  });
  expect((await db.register_sessions.findOne(row.id).exec(true)).status).toBe('open');
  expect(await db.closures.count().exec()).toBe(0);
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted, leaveOut, approvedBy: 'manager' });
    expect(z.toJSON().breakdowns.held_out_sales).toMatchObject([{ confirmed_by: 'manager' }]);
  });
  expect((await db.register_sessions.findOne(row.id).exec(true)).status).toBe('closed');
});

describe('leaving a sale out after the store applied the open', () => {
  let first: Awaited<ReturnType<typeof atFailureLimit>>;
  const capabilities = { orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 500 } };
  const offline = { counted, leaveOut, approvedBy: 'manager', storeUnreachable: Object.assign(new Error('x'), { code: 'network' }) };

  beforeEach(async () => {
    first = await atFailureLimit({ commands: db.register_commands, capabilities });
    const key = `session.open:${first.row.id}`;
    await waitFor(async () => expect(await db.register_commands.findOne(key).exec()).not.toBeNull());
    await (await db.register_commands.findOne(key).exec(true)).incrementalPatch({ syncStatus: 'applied' });
    await waitFor(() => expect(first.result.current.liveAtStore).toBe(true));
  });

  it('F5: an offline close records the held sale, amount, confirmer and time without adding the cash', async () => {
    await act(async () => {
      const z = await first.result.current.actions.closeSession(offline);
      const session = await db.register_sessions.findOne(first.row.id).exec(true);
      expect(session.status).toBe('closed');
      expect(z.expected.cash).toBe(10000);
      expect(z.variance.cash).toBe(600);
      expect(z.toJSON().breakdowns.held_out_sales).toMatchObject([{
        ...closedWithout[0], reason: 'not_booked', confirmed_by: 'manager', confirmed_at: session.closed_at_gmt,
      }]);
    });
    expect(isHeldOrderPay((await db.pos_orders.findOne('local').exec(true)).toMutableJSON(), 'register')).toBe(true);
    const key = `closure.submit:${first.row.id}`;
    await waitFor(async () => expect((await db.register_commands.findOne(key).exec())?.version).toBe(3));
    expect((await db.register_commands.findOne(key).exec(true)).payload).not.toHaveProperty('approval');
  });

  it('F6: the next opening lists and books the sale held out offline into exactly one Z', async () => {
    await act(async () => { await first.result.current.actions.closeSession(offline); });
    first.unmount();
    first.recover();
    const next = await start(true, 'EUR', undefined, { commands: db.register_commands, capabilities });
    expect(next.firstHeld).toBe(600);
    const session = await next.open(10600, 600);
    expect(session.opening_held_order_ids).toStrictEqual(['local']);
    expect((await db.pos_orders.findOne('local').exec(true)).sessionId).toBe(session.id);
    const key = `session.open:${session.id}`;
    await waitFor(async () => expect(await db.register_commands.findOne(key).exec()).not.toBeNull());
    await (await db.register_commands.findOne(key).exec(true)).incrementalPatch({ syncStatus: 'applied' });
    await act(async () => {
      const z = await next.result.current.actions.closeSession({ counted });
      expect(z.order_ids).toStrictEqual(['local']);
      expect(z.expected.cash).toBe(10600);
      expect(z.variance.cash).toBe(0);
    });
    const closures = await readFresh(db.closures, { selector: {} });
    expect(closures).toHaveLength(2);
    expect(closures.flatMap((z) => z.order_ids)).toStrictEqual(['local']);
    expect(closures.reduce((total, z) => total + z.period_sales_total_minor, 0)).toBe(600);
  });

  it('F7: an offline failure cannot confirm a different held amount', async () => {
    await act(async () => {
      await expect(first.result.current.actions.closeSession({ ...offline, leaveOut: [{ saleId: 'local', amountMinor: 599 }] }))
        .rejects.toMatchObject({ name: 'RegisterPageSaleNotBookedError', sales: [candidate] });
    });
    expect(await db.closures.count().exec()).toBe(0);
  });

  it('F8: a 500 response still requires proof to leave a sale out over the threshold', async () => {
    const storeUnreachable = Object.assign(new Error('x'), { status: 500 });
    await act(async () => {
      await expect(first.result.current.actions.closeSession({ ...offline, storeUnreachable })).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
    });
    expect(await db.closures.count().exec()).toBe(0);
  });

  it('F10: reapproval requeues the proof and preserves the Z including the original held sale confirmation', async () => {
    const { result, row } = first;
    await act(async () => { await result.current.actions.closeSession(offline); });
    const frozen = (await db.closures.findOne(row.id).exec(true)).toMutableJSON(true);
    expect(frozen.breakdowns.held_out_sales).toMatchObject([{ ...closedWithout[0], confirmed_by: 'manager' }]);
    const key = `closure.submit:${row.id}`;
    await waitFor(async () => expect((await db.register_commands.findOne(key).exec())?.syncStatus).toBe('pending'));
    const code = 'register_approval_required';
    const data = { sessionId: row.id, thresholdMinor: 500, variance: { cash: 600 } };
    await (await db.register_commands.findOne(key).exec(true)).incrementalPatch({ syncStatus: 'rejected', error: { code, message: 'Refused', data } });
    await waitFor(() => expect(result.current.approvalNeeded).toMatchObject({ closureId: row.id, code, variance: data.variance, liveAtStore: true }));
    await act(async () => {
      await result.current.actions.reapproveClosure({ closureId: row.id, approval: 'proof-2', approvedBy: 'mgr-2' });
    });
    await waitFor(() => expect(result.current.approvalNeeded).toBeNull());
    expect((await db.register_commands.findOne(key).exec(true)).toJSON()).toMatchObject({
      syncStatus: 'pending', version: 3, payload: { approval: 'proof-2', approvedBy: 'mgr-2' },
    });
    expect((await db.closures.findOne(row.id).exec(true)).toMutableJSON(true)).toStrictEqual(frozen);
  });

  it('F12: leaving a sale out never stores or logs the approval request error', async ({ onTestFinished }) => {
    const logs: unknown[] = [];
    for (const logger of [registerFactsLogger, registerCommandsLogger]) {
      logger.addSink({ id: 'offline-close', levels: ['debug', 'info', 'warn', 'error'], write: (entry) => logs.push(entry) });
      onTestFinished(() => logger.removeSink('offline-close'));
    }
    const storeUnreachable = Object.assign(new Error('private approval failure'), { code: 'network' });
    await act(async () => { await first.result.current.actions.closeSession({ ...offline, storeUnreachable }); });
    await waitFor(async () => expect(await db.register_commands.findOne(`closure.submit:${first.row.id}`).exec()).not.toBeNull());
    const docs = await Promise.all(Object.values(db.collections).map((collection) => collection.find().exec()));
    const json = JSON.stringify([docs, await readRegister(db.register_sessions), logs]);
    expect(json).not.toContain(storeUnreachable.message);
    expect(json).not.toMatch(/storeUnreachable|"code":"network"/);
  });
});

it('held out closes with an approver alone while the session is not live at the store', async () => {
  const { result, row } = await atFailureLimit({
    commands: db.register_commands, capabilities: { orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 100000 } },
  });
  expect(result.current.liveAtStore).toBe(false);
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted, leaveOut, approvedBy: 'manager' });
    expect(z.toJSON().breakdowns.held_out_sales).toHaveLength(1);
  });
  expect((await db.register_sessions.findOne(row.id).exec(true)).status).toBe('closed');
});

it('11 held out still checks the approved variance', async () => {
  const { result, row } = await atFailureLimit({ threshold: 100 });
  await act(async () => {
    await expect(result.current.actions.closeSession({ counted, leaveOut, approvedBy: 'manager', approvedVariance: { cash: 0 } }))
      .rejects.toBeInstanceOf(RegisterApprovalRequiredError);
  });
  expect(await db.closures.count().exec()).toBe(0);
  expect((await db.register_sessions.findOne(row.id).exec(true)).status).toBe('open');
});

it('12 held out reads variance only with the confirmed list', async () => {
  const { result } = await atFailureLimit();
  await expect(result.current.actions.closureVariance(counted)).rejects.toMatchObject({
    name: 'RegisterPageSaleNotBookedError', sales: [candidate],
  });
  await expect(result.current.actions.closureVariance(counted, { leaveOut })).resolves.toStrictEqual({ cash: 600 });
});

it('13 held out retries a failed closure insert with the original confirmation', async () => {
  const { result, row } = await atFailureLimit();
  const insert = vi.spyOn(db.closures, 'insert').mockRejectedValueOnce(new Error('closure write failed'));
  await act(async () => {
    await expect(result.current.actions.closeSession({ counted, leaveOut })).rejects.toThrow('closure write failed');
  });
  const session = await db.register_sessions.findOne(row.id).exec(true);
  expect(session.status).toBe('closed');
  expect(session.toJSON().closed_without).toStrictEqual(closedWithout);
  expect(await db.closures.count().exec()).toBe(0);
  const entry = [{ ...closedWithout[0], reason: 'not_booked', confirmed_by: '7', confirmed_by_name: 'Pat', confirmed_at: session.closed_at_gmt }];
  const attempted = insert.mock.calls[0][0];
  assert('breakdowns' in attempted);
  expect(attempted.breakdowns.held_out_sales).toStrictEqual(entry);
  insert.mockRestore();
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted });
    expect(z.toJSON().breakdowns.held_out_sales).toStrictEqual(entry);
  });
  expect((await db.closures.findOne(row.id).exec(true)).toJSON().breakdowns.held_out_sales).toStrictEqual(entry);
});

it("held out keeps the confirming manager's name on a close resumed after a restart", async () => {
  const first = await atFailureLimit({ threshold: 100000 });
  const insert = vi.spyOn(db.closures, 'insert').mockRejectedValueOnce(new Error('closure write failed'));
  await act(async () => {
    await expect(first.result.current.actions.closeSession({ counted, leaveOut, approvedBy: 'manager', approvedByName: 'Manager' }))
      .rejects.toThrow('closure write failed');
  });
  expect((await db.register_sessions.findOne(first.row.id).exec(true)).status).toBe('closed');
  expect(await db.closures.count().exec()).toBe(0);
  insert.mockRestore();
  first.unmount();
  const { result } = await start(true, undefined, 100000, {
    labels: { resolveCashierName: (id) => id === 'manager' ? 'Manager from the list' : id },
  });
  expect(result.current.session).toMatchObject({ id: first.row.id, status: 'closed' });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted });
    // The Z's row was reserved before the write failed, so it keeps the name given at the confirm, not the list's.
    expect(z.toJSON().breakdowns.held_out_sales).toMatchObject([{ confirmed_by: 'manager', confirmed_by_name: 'Manager' }]);
  });
});

it('14 held out requires an explicit list only when closing a session with listed sales', async () => {
  const sessions = db.register_sessions;
  const row = await openSession(sessions, { ...input, countedFloatMinor: 10600, held });
  await expect(closeSession(sessions, row.id, { counted })).rejects.toBeInstanceOf(RegisterPageSaleNotBookedError);
  expect((await sessions.findOne(row.id).exec(true)).status).toBe('open');
  const closed = await closeSession(sessions, row.id, { counted, closedWithout: [] });
  expect(closed.status).toBe('closed');
  expect(closed.closed_without).toBeNull();
  const again = await closeSession(sessions, row.id, { counted: { cash: 1 } });
  expect(again.toJSON()).toStrictEqual(closed.toJSON());
  const plain = await openSession(sessions, input);
  expect((await closeSession(sessions, plain.id, { counted: { cash: 10000 } })).status).toBe('closed');
});

it('15 held out caps missing cash at the low opening count after cancellation', async () => {
  const sale = await db.pos_orders.insert(page());
  db.pos_orders.preSave((order) => {
    if (order.sessionId) throw new Error('booking failed');
  }, false);
  const { result, open } = await start();
  await open(500, 600, true);
  await act(async () => { await sale.incrementalPatch(cancelled); });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 500 } });
    expect(z.toJSON().breakdowns.held_cash_not_in_sales).toStrictEqual({ amount_minor: 500, order_ids: ['local'] });
  });
});

it('16 held out keeps the full sale cash even after a low opening count', async () => {
  const { result } = await atFailureLimit({ low: true });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 500 }, leaveOut });
    expect(z.toJSON().breakdowns).not.toHaveProperty('held_cash_not_in_sales');
    expect(z.toJSON().breakdowns.held_out_sales).toMatchObject([{ cash_minor: 600 }]);
  });
});

it('17 held out separates a mixed sale total from its cash', async () => {
  const { result } = await atFailureLimit({ gateway: 400 });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted, leaveOut: [{ saleId: 'local', amountMinor: 1000 }] });
    expect(z.toJSON().breakdowns.held_out_sales).toMatchObject([{ amount_minor: 1000, cash_minor: 600 }]);
    expect(z.variance.cash).toBe(600);
  });
});

it('18 held out counts a sale booked by a racing retry as a normal sale', async () => {
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10600, held });
  const sale = { ...page(), sessionId: row.id };
  const session = await closeSession(db.register_sessions, row.id, { counted, closedWithout });
  const z = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session,
    counted: 10600, otherTenders: {}, movements: [], orders: [sale], softwareVersion: '1.0.0' });
  expect(z.toJSON().breakdowns).not.toHaveProperty('held_out_sales');
  expect(z.toJSON().breakdowns).not.toHaveProperty('held_cash_not_in_sales');
  expect(z.order_ids).toStrictEqual(['local']);
  expect(z.expected.cash).toBe(10600);
  expect(z.variance.cash).toBe(0);
  expect(z.period_sales_total_minor).toBe(600);
});

it('2 unbooked counts the 30 second retries before the first close', async () => {
  await db.pos_orders.insert(page());
  let attempts = 0;
  db.pos_orders.preSave(() => {
    attempts++;
    throw new Error('booking failed');
  }, false);
  const { result, unmount } = await start();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    await act(async () => {
      await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10600, heldCashMinor: 600 });
    });
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    for (let attempt = 2; attempt <= 5; attempt++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      await vi.waitFor(() => expect(attempts).toBe(attempt));
    }
    await act(async () => {
      await expect(result.current.actions.closeSession({ counted: { cash: 10600 } })).rejects.toMatchObject({ message: leaveOutMessage });
    });
  } finally {
    unmount();
    vi.useRealTimers();
  }
});

it('3 unbooked closes after recovery and starts the next session with a fresh count', async () => {
  await db.pos_orders.insert(page());
  let failing = true;
  db.pos_orders.preSave(() => {
    if (failing) throw new Error('booking failed');
  }, false);
  const first = await start();
  await first.open(10600, 600);
  await act(async () => {
    for (let i = 0; i < 2; i++) {
      await expect(first.result.current.actions.closeSession({ counted: { cash: 10600 } })).rejects.toMatchObject({ message: waitMessage });
    }
    failing = false;
    const z = await first.result.current.actions.closeSession({ counted: { cash: 10600 } });
    expect(z.order_ids).toEqual(['local']);
    expect(z.expected.cash).toEqual(10600);
  });
  first.unmount();
  await db.pos_orders.insert({ ...page(), id: 'other', saleId: 'other' });
  failing = true;
  const next = await start();
  await next.open(10600, 600);
  await act(async () => {
    await expect(next.result.current.actions.closeSession({ counted: { cash: 10600 } })).rejects.toMatchObject({ message: waitMessage });
  });
});

it('3 unbooked forgets failed tries once every listed sale has booked, also within one session', async () => {
  await db.pos_orders.insert(page());
  let failing = true;
  db.pos_orders.preSave((order) => {
    if (failing && order.sessionId) throw new Error('booking failed');
  }, false);
  const { result } = await start();
  await act(async () => {
    await openSession(db.register_sessions, { ...input, countedFloatMinor: 10900, held: { cashMinor: 900, orderIds: ['local', 'other'] } });
  });
  await waitFor(() => expect(result.current.session).not.toBeNull());
  const refused = async () => {
    await act(async () => {
      await expect(result.current.actions.closureVariance({ cash: 10900 })).rejects.toMatchObject({ message: waitMessage });
    });
  };
  for (let attempt = 1; attempt <= 4; attempt++) await refused();
  failing = false;
  await act(async () => { await result.current.actions.closureVariance({ cash: 10900 }); });
  expect((await db.pos_orders.findOne('local').exec(true)).sessionId).toEqual(result.current.session!.id);
  failing = true;
  await act(async () => { await db.pos_orders.insert({ ...page(300), id: 'other', saleId: 'other' }); });
  await refused();
});

it('7 unbooked names a listed sale that another session holds', async () => {
  const sale = await db.pos_orders.insert(page());
  const { result, open } = await start();
  const row = await open(10600, 600);
  await act(async () => { await sale.getLatest().incrementalPatch({ sessionId: 'elsewhere', toCheckSessionId: row.id }); });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10600 } });
    expect(z.expected.cash).toEqual(10000);
    expect(z.breakdowns.held_cash_not_in_sales).toEqual({ amount_minor: 600, order_ids: ['local'] });
  });
});

it.each([
  { name: '4 unbooked cancelled before booking', booked: false, gateway: 0 },
  { name: '5 unbooked cancelled after booking', booked: true, gateway: 0 },
  { name: '9 unbooked excludes the cancelled gateway leg', booked: false, gateway: 400 },
])('$name', async ({ booked, gateway }) => {
  const sale = await db.pos_orders.insert(page(600, gateway));
  db.pos_orders.preSave((order) => {
    if (!booked && order.sessionId) throw new Error('booking failed');
  }, false);
  const { result, open } = await start();
  const row = await open(10600, 600);
  expect((await db.pos_orders.findOne('local').exec(true)).sessionId).toEqual(booked ? row.id : undefined);
  await act(async () => { await sale.incrementalPatch(cancelled); });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10600 } });
    expect(z.expected.cash).toEqual(10000);
    expect(z.variance.cash).toEqual(600);
    expect(z.breakdowns.held_cash_not_in_sales).toEqual({ amount_minor: 600, order_ids: ['local'] });
  });
});

it.each([0, 400])('6 unbooked names only the cancelled sale and its cash (booked sale with gateway %i)', async (gateway) => {
  await db.pos_orders.insert(page(600, gateway));
  const other = await db.pos_orders.insert({ ...page(300), id: 'other', saleId: 'other' });
  const { result, open } = await start();
  await open(10900, 900);
  await act(async () => { await other.incrementalPatch(cancelled); });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10900 } });
    expect(z.expected.cash).toEqual(10600);
    expect(z.variance.cash).toEqual(300);
    expect(z.breakdowns.held_cash_not_in_sales).toEqual({ amount_minor: 300, order_ids: ['other'] });
  });
});

it('7 unbooked omits the key when the listed sale books', async () => {
  await db.pos_orders.insert(page());
  const { result, open } = await start();
  await open(10600, 600);
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10600 } });
    expect(z.expected.cash).toEqual(10600);
    expect(z.toJSON().breakdowns).not.toHaveProperty('held_cash_not_in_sales');
  });
});

it('8 unbooked omits the key for an ordinary cancelled till sale', async () => {
  const { result, open } = await start();
  const row = await open(10000);
  await act(async () => {
    const sale = await db.pos_orders.insert({ ...order, sessionId: row.id, subtotalMinor: 600, totalMinor: 600,
      payments: [{ id: 'till', method: 'cash', amountMinor: 600 }] });
    await sale.incrementalPatch(cancelled);
  });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10600 } });
    expect(z.expected.cash).toEqual(10000);
    expect(z.toJSON().breakdowns).not.toHaveProperty('held_cash_not_in_sales');
  });
});

it.each([
  { name: '13 unbooked stops the timer when the listed sale is cancelled', missing: false },
  { name: '14 unbooked restarts the timer when a missing listed sale arrives held', missing: true },
])('$name', async ({ missing }) => {
  const sale = await db.pos_orders.insert(page());
  db.pos_orders.preSave((order) => {
    if (order.id === 'local' && order.sessionId) throw new Error('booking failed');
  }, false);
  const { result, unmount } = await start();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    await act(async () => {
      if (missing) {
        await openSession(db.register_sessions, { ...input, countedFloatMinor: 10900, held: { cashMinor: 900, orderIds: ['local', 'other'] } });
      } else {
        await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10600, heldCashMinor: 600 });
      }
    });
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    await act(async () => { await db.pos_orders.insert({ ...page(), id: 'unlisted', saleId: 'unlisted' }); });
    await act(async () => { await sale.incrementalPatch(cancelled); });
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(0));
    if (missing) {
      await act(async () => { await db.pos_orders.insert({ ...page(300), id: 'other', saleId: 'other' }); });
      await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      await vi.waitFor(() => expect(result.current.expected.cash).toBe(10300));
      expect((await db.pos_orders.findOne('other').exec(true)).sessionId).toEqual(result.current.session!.id);
      expect(vi.getTimerCount()).toBe(0);
    }
    unmount();
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  { name: '15 unbooked leaves a booked sale in the abandoned session', status: 'abandoned', booked: true },
  { name: '16 unbooked leaves a booked sale in the superseded session', status: 'superseded', booked: true },
  { name: '17 unbooked carries a failed booking into the next session after abandonment', status: 'abandoned', booked: false },
] as const)('$name', async ({ status, booked }) => {
  await db.pos_orders.insert(page());
  let failing = !booked;
  db.pos_orders.preSave(() => {
    if (failing) throw new Error('booking failed');
  }, false);
  const first = await start();
  const row = await first.open(10600, 600);
  expect((await db.pos_orders.findOne('local').exec(true)).sessionId).toEqual(booked ? row.id : undefined);
  await act(async () => { await (await db.register_sessions.findOne(row.id).exec(true)).incrementalPatch({ status }); });
  first.unmount();
  failing = false;
  const next = await start();
  const cash = booked ? 0 : 600;
  expect(next.firstHeld).toBe(cash);
  const session = await next.open(10000 + cash, cash);
  expect(session.opening_held_order_ids).toEqual(booked ? null : ['local']);
  expect((await db.pos_orders.findOne('local').exec(true)).sessionId).toEqual(booked ? row.id : session.id);
  await act(async () => {
    const z = await next.result.current.actions.closeSession({ counted: { cash: 10000 + cash } });
    expect(z.order_ids).toEqual(booked ? [] : ['local']);
    expect(z.expected.cash).toEqual(10000 + cash);
  });
  expect(await db.closures.count().exec()).toBe(1);
});

it.each([
  { name: '1 short by €1', count: 500, variance: -100, extra: 0 },
  { name: '2 short by the full amount', count: 0, variance: -600, extra: 0 },
  { name: '6 short with two held sales', count: 500, variance: -100, extra: 200 },
])('$name', async ({ count, variance, extra }) => {
  await db.pos_orders.insert(page(600 - extra));
  if (extra) await db.pos_orders.insert({ ...page(extra), id: 'other', saleId: 'other' });
  const ids = extra ? ['local', 'other'] : ['local'];
  const { result, open } = await start();
  const row = await open(count, 600, true);
  expect(row).toMatchObject({
    counted_float_minor: 0, opening_counted_minor: count, opening_held_minor: 600, opening_variance_minor: -10000,
  });
  expect(row.opening_held_order_ids).toStrictEqual(ids);
  await waitFor(() => expect(result.current.expected.cash).toBe(600));
  for (const id of ids) expect((await db.pos_orders.findOne(id).exec(true)).sessionId).toBe(row.id);
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: count } });
    expect(z.till_expected.cash).toBe(600);
    expect(z.variance.cash).toBe(variance);
    expect([...z.order_ids].sort()).toStrictEqual(ids);
    expect(z.toJSON().breakdowns.payment_methods).toMatchObject({ cash: { sales_minor: 600 } });
  });
});

it('3 short without confirmation refuses to open', async () => {
  await db.pos_orders.insert(page());
  const { open } = await start();
  await expect(open(500, 600, false)).rejects.toBeInstanceOf(RegisterOpeningCountBelowHeldError);
  expect(await db.register_sessions.count().exec()).toBe(0);
});

it('4 short confirmation leaves a sufficient count unchanged', async () => {
  await db.pos_orders.insert(page());
  const { open } = await start();
  expect((await open(10600, 600, true)).counted_float_minor).toBe(10000);
});

it('5 short confirmation refuses changed held cash', async () => {
  await db.pos_orders.insert(page());
  const { open, firstHeld } = await start();
  expect(firstHeld).toBe(600);
  await act(async () => { await db.pos_orders.insert({ ...page(300), id: 'other', saleId: 'other' }); });
  await expect(open(500, 600, true)).rejects.toBeInstanceOf(RegisterHeldCashChangedError);
  expect(await db.register_sessions.count().exec()).toBe(0);
});

it.each([-100, 500.5, 10600.5])('7 short confirmation refuses invalid count %s', async (count) => {
  await db.pos_orders.insert(page());
  const { open } = await start();
  await expect(open(count, 600, true)).rejects.toBeInstanceOf(RegisterOpeningCountBelowHeldError);
  expect(await db.register_sessions.count().exec()).toBe(0);
});

it.each([-100, 600.5])('7 short confirmation refuses invalid held cash %s', async (cashMinor) => {
  await expect(openSession(db.register_sessions, {
    ...input, countedFloatMinor: 500, held: { ...held, cashMinor }, acceptBelowHeld: true,
  })).rejects.toBeInstanceOf(RegisterOpeningCountBelowHeldError);
  expect(await db.register_sessions.count().exec()).toBe(0);
});

it('14 short resumes a closed session with a listed sale still held', async () => {
  await db.pos_orders.insert(page());
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10600, held });
  await closeSession(db.register_sessions, row.id, { counted: { cash: 10600 }, closedWithout: [] });
  const { result } = await start();
  expect(result.current.session).toMatchObject({ status: 'closed', opening_held_order_ids: [order.id] });
  expect((await db.pos_orders.findOne(order.id).exec(true)).sessionId).toBeUndefined();
  expect(await db.closures.count().exec()).toBe(0);
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10600 } });
    expect(z.id).toBe(row.id);
  });
  expect((await db.closures.findOne(row.id).exec(true)).session_id).toBe(row.id);
});

it('15 short retries the opening booking before checking approval on immediate close', async () => {
  await db.pos_orders.insert(page());
  let attempts = 0;
  db.pos_orders.preSave(() => {
    if (++attempts === 1) throw new Error('booking failed');
  }, false);
  const { result, open } = await start(true, undefined, 100);
  await open(10600, 600);
  expect(attempts).toBe(1);
  expect(result.current.varianceThreshold).toBe(100);
  expect(result.current.expected.cash).toBe(10000);
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10600 } });
    expect(z.till_expected.cash).toBe(10600);
    expect(z.variance.cash).toBe(0);
    expect(z.order_ids).toStrictEqual([order.id]);
  });
  expect(attempts).toBe(2);
});

it.each([true, false])('16 short retries while counting and clears the timer (unmount before retry: %s)', async (early) => {
  await db.pos_orders.insert(page());
  let attempts = 0;
  db.pos_orders.preSave(() => {
    if (++attempts === 1) throw new Error('booking failed');
  }, false);
  const { result, unmount } = await start();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    await act(async () => {
      await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10600, heldCashMinor: 600 });
    });
    await vi.waitFor(() => expect(result.current.expected.cash).toBe(10000));
    await act(async () => { await result.current.actions.startCounting(); });
    await vi.waitFor(() => expect(result.current.session?.status).toBe('counting'));
    expect(attempts).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    if (!early) {
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      await vi.waitFor(() => expect(result.current.expected.cash).toBe(10600));
      expect(attempts).toBe(2);
      expect(vi.getTimerCount()).toBe(0);
    }
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('17 short books an unlisted EUR gateway sale on mount with eur currency', async () => {
  const row = await openSession(db.register_sessions, input);
  expect(row.opening_held_order_ids).toBeNull();
  await db.pos_orders.insert(page(0, 1000));
  const { result } = await start(true, 'eur');
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  expect((await db.pos_orders.findOne(order.id).exec(true)).sessionId).toBe(row.id);
});

it('11 repairs an interrupted opening once', async () => {
  await db.pos_orders.insert(page());
  const off = await start(false);
  expect(off.firstHeld).toBe(0);
  off.unmount();
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10600, held });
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
  { name: '1 leaves late cash in the counted float', sale: { ...page(), lateSessionId: 'closed' }, count: 10600 },
  { name: '5 leaves unlisted non-late cash waiting', sale: page(), count: 10000 },
  { name: 'leaves unlisted mixed cash and gateway waiting', sale: page(600, 400), count: 10000 },
])('start $name', async ({ sale, count }) => {
  await openSession(db.register_sessions, { ...input, countedFloatMinor: count });
  const before = (await db.pos_orders.insert(sale)).toMutableJSON(true);
  const { result, open } = await start();
  await expect(open(10600)).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
  expect((await db.pos_orders.findOne(order.id).exec(true)).toMutableJSON(true)).toStrictEqual(before);
  expect(result.current.expected.cash).toBe(count);
});

it.each([
  { name: '2 books late cash covered by held cash', held: 600, sale: { ...page(), lateSessionId: 'closed' }, expected: 10600 },
  { name: '6 books a late gateway sale without held cash', held: 0, sale: { ...page(0, 1000), lateSessionId: 'closed' }, expected: 10000 },
])('start $name', async ({ held, sale, expected }) => {
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10000 + held, held: { cashMinor: held, orderIds: held ? [sale.id] : [] } });
  await db.pos_orders.insert(sale);
  const { result } = await start();
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  const booked = await db.pos_orders.findOne(order.id).exec(true);
  expect(booked.sessionId).toBe(row.id);
  expect(booked.lateSessionId).toBeUndefined();
  expect(result.current.expected.cash).toBe(expected);
});

it('start 3 books only the listed late sale when another late sale is waiting', async () => {
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10600, held });
  const before = (await db.pos_orders.insert({ ...page(), id: 'C', saleId: 'C', lateSessionId: 'closed' })).toMutableJSON(true);
  await db.pos_orders.insert({ ...page(), lateSessionId: 'closed' });
  const { result, open } = await start();
  await expect(open(10600)).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  const booked = await db.pos_orders.findOne(order.id).exec(true);
  expect(booked.sessionId).toBe(row.id);
  expect(booked.lateSessionId).toBeUndefined();
  expect((await db.pos_orders.findOne('C').exec(true)).toMutableJSON(true)).toStrictEqual(before);
  expect(result.current.expected.cash).toBe(10600);
});

it('start 4 cancelling the listed sale does not admit another late sale', async () => {
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10600, held });
  const booked = await db.pos_orders.insert({ ...page(), sessionId: row.id });
  await booked.incrementalPatch(cancelled);
  const before = (await db.pos_orders.insert({ ...page(), id: 'C', saleId: 'C', lateSessionId: 'closed' })).toMutableJSON(true);
  const { result, open } = await start();
  await expect(open(10600)).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
  expect((await db.pos_orders.findOne('C').exec(true)).toMutableJSON(true)).toStrictEqual(before);
  expect(result.current.expected.cash).toBe(10000);
});

it('start 10 books listed late cash whatever cash the till took', async () => {
  const row = await openSession(db.register_sessions, { ...input, countedFloatMinor: 10600, held });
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

it('retries a failed opening booking after 30 seconds without a remount', async () => {
  await db.pos_orders.insert(page());
  let attempts = 0;
  db.pos_orders.preSave(() => {
    if (++attempts === 1) throw new Error('booking failed');
  }, false);
  const { result } = await start();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    await act(async () => {
      await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10600, heldCashMinor: 600 });
    });
    await vi.waitFor(() => expect(result.current.expected.cash).toBe(10000));
    expect(attempts).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
    await vi.waitFor(() => expect(result.current.expected.cash).toBe(10600));
    expect(attempts).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

it('books a failed opening sale, cash and gateway, on immediate close', async () => {
  await db.pos_orders.insert(page(600, 400));
  let attempts = 0;
  db.pos_orders.preSave(() => {
    if (++attempts === 1) throw new Error('booking failed');
  }, false);
  const { result, open } = await start();
  await open(10600, 600);
  expect(attempts).toBe(1);
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10600 } });
    expect(z.till_expected).toEqual({ cash: 10600 });
    expect(z.variance).toEqual({ cash: 0 });
    expect(z.order_ids).toStrictEqual([order.id]);
    expect(z.period_sales_total_minor).toBe(1000);
    expect(z.toJSON().breakdowns.payment_methods).toMatchObject({
      cash: { sales_minor: 600 }, 'external:stripe': { sales_minor: 400, refunds_minor: 0 },
    });
  });
  expect(attempts).toBe(2);
});

it('refuses close without reserving a number until the sale books, then carries no hold forward', async () => {
  await db.pos_orders.insert(page());
  let failing = true;
  db.pos_orders.preSave(() => {
    if (failing) throw new Error('booking failed');
  }, false);
  const { result, open, unmount } = await start();
  const row = await open(10600, 600);
  const before = await readRegister(db.register_sessions);
  await act(async () => {
    await expect(result.current.actions.closeSession({ counted: { cash: 10600 } })).rejects.toBeInstanceOf(RegisterPageSaleNotBookedError);
  });
  expect((await db.register_sessions.findOne(row.id).exec(true)).status).toBe('open');
  expect(await db.closures.count().exec()).toBe(0);
  expect(await readRegister(db.register_sessions)).toStrictEqual(before);
  failing = false;
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10600 } });
    expect(z.number).toBe(1);
    expect(z.till_expected.cash).toBe(10600);
    expect(z.order_ids).toStrictEqual([order.id]);
  });
  unmount();
  const next = await start();
  expect(next.firstHeld).toBe(0);
  expect((await next.open(10600)).counted_float_minor).toBe(10600);
});

it('allows close after the store cancels a listed sale that could not book', async () => {
  const sale = await db.pos_orders.insert(page());
  db.pos_orders.preSave((order) => {
    if (order.sessionId) throw new Error('booking failed');
  }, false);
  const { result, open } = await start();
  await open(10600, 600);
  await act(async () => { await sale.incrementalPatch(cancelled); });
  await act(async () => {
    const z = await result.current.actions.closeSession({ counted: { cash: 10000 } });
    expect(z.till_expected.cash).toBe(10000);
  });
});

it('closureVariance refuses while booking fails and books before reading expected cash', async () => {
  await db.pos_orders.insert(page());
  let failing = true;
  db.pos_orders.preSave(() => {
    if (failing) throw new Error('booking failed');
  }, false);
  const { result, open } = await start();
  const row = await open(10600, 600);
  await expect(result.current.actions.closureVariance({ cash: 10600 })).rejects.toBeInstanceOf(RegisterPageSaleNotBookedError);
  failing = false;
  await act(async () => {
    expect(await result.current.actions.closureVariance({ cash: 10600 })).toStrictEqual({ cash: 0 });
  });
  expect((await db.pos_orders.findOne(order.id).exec(true)).sessionId).toBe(row.id);
});

it('holds and books only EUR sales at opening and on remount', async () => {
  await db.pos_orders.insert(page());
  const usd = (await db.pos_orders.insert({ ...page(300), id: 'usd', saleId: 'usd', currency: 'USD' })).toMutableJSON(true);
  const card = (await db.pos_orders.insert({ ...page(0, 1000), id: 'card', saleId: 'card', currency: 'USD' })).toMutableJSON(true);
  const first = await start(true, 'EUR');
  expect(first.firstHeld).toBe(600);
  const row = await first.open(10600, 600);
  expect(row.opening_held_order_ids).toStrictEqual([order.id]);
  await waitFor(() => expect(first.result.current.expected.cash).toBe(10600));
  for (const sale of [usd, card]) expect((await db.pos_orders.findOne(sale.id).exec(true)).toMutableJSON(true)).toStrictEqual(sale);
  first.unmount();
  const second = await start(true, 'EUR');
  await expect(second.open(10600)).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
  expect(second.result.current.salesCount).toBe(1);
  for (const sale of [usd, card]) expect((await db.pos_orders.findOne(sale.id).exec(true)).toMutableJSON(true)).toStrictEqual(sale);
});
