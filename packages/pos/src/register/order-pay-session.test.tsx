import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, assert, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { applyOrderPayRecord, bookHeldOrderPay, heldOrderPayCashMinor } from '../order-pay/apply-record';
import type { OrderPayRecord } from '../order-pay/types';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { readFresh } from '../rxdb';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import {
  closeSession, openSession, stampSession, sweepOrphanStamps, writeClosure,
  type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection,
} from './session-store';
import { useRegisterSession } from './use-register-session';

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

it.each(['stamped', 'held'])('counts a %s page sale once in the live session and its Z', async (kind) => {
  const sessions = db.register_sessions;
  const initial = kind === 'stamped' ? await openSession(sessions, input) : undefined;
  const sale = initial ? await stampSession(order, initial.id, sessions) : order;
  const applied = applyOrderPayRecord(sale, record, { registerId: 'register', openSessionId: initial?.id });
  assert(applied.kind === 'applied');
  const { result, unmount } = renderHook(() => useRegisterSession({
    sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders, register: sessions,
    storeKey: 'store', registerId: 'register', enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
  }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.expected).toStrictEqual(initial ? { cash: 10000 } : {});
  expect(result.current.salesCount).toBe(0);
  await act(async () => { await db.pos_orders.insert(applied.order); });
  if (!initial) {
    expect(result.current.expected).toStrictEqual({});
    expect(heldOrderPayCashMinor([applied.order], 'register')).toBe(600);
    await act(async () => { await openSession(sessions, input); });
    await waitFor(() => expect(result.current.expected.cash).toBe(10000));
    expect(result.current.salesCount).toBe(0);
    const sessionId = result.current.session!.id;
    await act(async () => {
      const doc = await db.pos_orders.findOne(order.id).exec(true);
      const booked = await doc.incrementalModify((row) => bookHeldOrderPay(row, sessionId, sessions, 'register'));
      expect(booked.sessionId).toBe(sessionId);
      expect(heldOrderPayCashMinor([booked], 'register')).toBe(0);
    });
  }
  await waitFor(() => expect(result.current.expected.cash).toBe(10600));
  expect(result.current.salesCount).toBe(1);
  const sessionId = result.current.session!.id;
  unmount();
  const closure = await close(sessionId, 10600);
  expect(closure.till_expected.cash).toBe(10600);
  expect(closure.breakdowns).toMatchObject({ payment_methods: { cash: { sales_minor: 600 } }, transaction_count: 1 });
  expect(closure.order_ids).toStrictEqual([order.id]);
});

it('holds a late page sale again and books it without changing the first Z', async () => {
  const sessions = db.register_sessions;
  const first = await openSession(sessions, input);
  const applied = applyOrderPayRecord(await stampSession(order, first.id, sessions), record, { registerId: 'register', openSessionId: first.id });
  assert(applied.kind === 'applied');
  expect(heldOrderPayCashMinor([applied.order], 'register')).toBe(0);
  const frozen = (await close(first.id, 10000)).toMutableJSON(true);
  expect(frozen.order_ids).toStrictEqual([]);
  expect(frozen.till_expected.cash).toBe(10000);
  await db.pos_orders.insert(applied.order);
  expect(await sweepOrphanStamps({ sessions, closures: db.closures, orders: db.pos_orders,
    registerId: 'register', register: sessions, storeKey: 'store' })).toStrictEqual([order.id]);
  const late = await db.pos_orders.findOne(order.id).exec(true);
  expect(late.sessionId).toBeUndefined();
  expect(late.lateSessionId).toBe(first.id);
  expect(heldOrderPayCashMinor([late], 'register')).toBe(600);
  const second = await openSession(sessions, input);
  const booked = await late.incrementalModify((row) => bookHeldOrderPay(row, second.id, sessions, 'register'));
  expect(booked.sessionId).toBe(second.id);
  expect(booked.toJSON()).not.toHaveProperty('lateSessionId');
  expect(heldOrderPayCashMinor([booked], 'register')).toBe(0);
  const closure = await close(second.id, 10600);
  expect(closure.till_expected.cash).toBe(10600);
  expect(closure.order_ids).toStrictEqual([order.id]);
  expect((await db.closures.findOne(first.id).exec(true)).toMutableJSON(true)).toStrictEqual(frozen);
});
