import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, assert, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { reportOrderFromPosOrder } from '../reports/adapters';
import { readFresh } from '../rxdb';
import { takingsByMethod } from './expected';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import {
  closeSession, openSession, writeClosure,
  type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection,
} from './session-store';
import { useRegisterSession } from './use-register-session';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection;
  closures: ClosureCollection; pos_orders: RxCollection<PosOrder>;
}>;
let sessionId: string;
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
  sessionId = (await openSession(db.register_sessions, {
    registerId: 'register', storeKey: 'store', expectedFloatMinor: 10000, countedFloatMinor: 10000,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 21 },
  })).id;
});
afterEach(async () => {
  cleanup();
  await db.remove();
});

const now = '2026-12-21T11:00:00Z';
function sale(id: string, payments: PosOrder['payments'], total = 1000): PosOrder {
  return {
    id, saleId: id, currency: 'EUR', createdAt: now, updatedAt: now, sessionId,
    lines: [], payments, customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    subtotalMinor: total, discountMinor: 0, taxMinor: 0, totalMinor: total, commandId: id, syncStatus: 'pending',
  };
}

const stripe = { method: 'stripe', title: 'Card (Stripe)' };
function page(cash = 0, card: { method: string; title?: string } = stripe, id = 'page') {
  const applied = applyOrderPayRecord({ ...sale(id, []), serverRefs: { orderId: id, totalMinor: 1000 } }, {
    attemptId: id, saleId: id, storeOrderId: id, currency: 'EUR', paidAt: now,
    readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000, drawerMinor: cash,
    payments: [
      ...(cash ? [{ id: 'p1', method: 'cod', amountMinor: cash, drawer: true }] : []),
      { id: 'p2', ...card, amountMinor: 1000 - cash, drawer: false },
    ],
  }, { registerId: 'register', openSessionId: sessionId });
  assert(applied.kind === 'applied');
  return applied.order;
}

function reopened(): PosOrder {
  return { ...sale('reopened', [
    { id: 'old', storePaymentId: 'store', method: 'external', amountMinor: 500 },
    { id: 'till', method: 'cash', amountMinor: 500 },
  ]), storeOrderId: '42' };
}

const terminal = () => sale('terminal', [{ id: 'till', method: 'external', amountMinor: 500 }], 500);
async function close(orders: PosOrder[], counted = 10000, otherTenders = {}) {
  const session = await closeSession(db.register_sessions, sessionId, { counted: { cash: counted, ...otherTenders } });
  return (await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted,
    otherTenders, movements: [], orders, softwareVersion: '1.0.0' })).toJSON();
}

const cardTotal = { sales_minor: 1000, refunds_minor: 0, name: 'Card (Stripe)' };
const five = { sales_minor: 500, refunds_minor: 0 };

it('1 counts page card sales outside the drawer', async () => {
  const z = await close([page()]);
  expect(z.breakdowns.payment_methods).toStrictEqual({ 'external:stripe': cardTotal });
  expect(z.till_expected).toStrictEqual({ cash: 10000 });
  expect(z.expected).toStrictEqual({ cash: 10000 });
  expect(z.counted).toStrictEqual({ cash: 10000 });
  expect(z.variance).toStrictEqual({ cash: 0 });
  expect(z.period_sales_total_minor).toBe(1000);
  expect(z.breakdowns.transaction_count).toBe(1);
  expect(z.breakdowns).not.toHaveProperty('tax_includes_store_paid');
});

it('2 splits page cash and card', async () => {
  const z = await close([page(600)], 10600);
  expect(z.breakdowns.payment_methods).toStrictEqual({
    cash: { sales_minor: 600, refunds_minor: 0 }, 'external:stripe': { ...cardTotal, sales_minor: 400 },
  });
  expect(z.till_expected).toStrictEqual({ cash: 10600 });
  expect(z.period_sales_total_minor).toBe(1000);
});

it('3 separates the till terminal from Stripe', async () => {
  const z = await close([page(), terminal()], 10000, { external: 500 });
  expect(z.breakdowns.payment_methods).toStrictEqual({ external: five, 'external:stripe': cardTotal });
  expect(z.till_expected).toStrictEqual({ cash: 10000, external: 500 });
  expect(z.period_sales_total_minor).toBe(1500);
});

it('4 names an untitled method by id', async () => {
  const z = await close([page(0, { method: 'stripe' })]);
  expect(z.breakdowns.payment_methods).toStrictEqual({ 'external:stripe': { ...cardTotal, name: 'stripe' } });
});

it('5 round-trips an escaped gateway key', async () => {
  const z = await close([page(0, { method: 'my.gate%way' })]);
  expect(z.breakdowns.payment_methods).toStrictEqual({ 'external:my%2Egate%25way': { ...cardTotal, name: 'my.gate%way' } });
  expect(await readFresh(db.closures, { selector: { id: sessionId } })).toStrictEqual([z]);
});

it('6 excludes earlier store money from sales', async () => {
  const z = await close([reopened()], 10500);
  expect(z.breakdowns.payment_methods).toStrictEqual({ cash: five });
  expect(z.period_sales_total_minor).toBe(500);
  expect(z.unsynced_total_minor).toBe(500);
  expect(z.breakdowns.tax_includes_store_paid).toBe(true);
});

it('7 keeps the store tax flag alongside page sales', async () => {
  const z = await close([page(), reopened()], 10500);
  expect(z.breakdowns.payment_methods).toStrictEqual({ cash: five, 'external:stripe': cardTotal });
  expect(z.period_sales_total_minor).toBe(1500);
  expect(z.breakdowns.tax_includes_store_paid).toBe(true);
});

it('8 excludes admin-rejected page sales', async () => {
  const z = await close([{ ...page(), syncStatus: 'rejected',
    error: { code: 'platform_error', message: 'rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } }]);
  expect(z.breakdowns.payment_methods).toStrictEqual({});
  expect(z.period_sales_total_minor).toBe(0);
  expect(z.breakdowns.transaction_count).toBe(0);
});

it('9 includes pending page money in unsynced totals', async () => {
  const z = await close([page()]);
  expect(z.unsynced_count).toBe(1);
  expect(z.unsynced_total_minor).toBe(1000);
});

it('10 reconciles takings by method with period sales', async () => {
  const orders = [page(), page(600, stripe, 'split'), page(0, stripe, 'another'), terminal()];
  const takings = takingsByMethod(orders, sessionId);
  const z = await close(orders, 10600, { external: 500 });
  const methods = z.breakdowns.payment_methods as Record<string, { sales_minor: number }>;
  expect(methods.cash.sales_minor).toBe(takings.cash.amountMinor);
  expect(methods.external.sales_minor).toBe(takings.external.amountMinor);
  expect(methods['external:stripe'].sales_minor).toBe(takings['external:stripe'].amountMinor);
  expect(Object.values(takings).reduce((sum, row) => sum + row.amountMinor, 0)).toBe(z.period_sales_total_minor);
  expect(Object.values(methods).reduce((sum, row) => sum + row.sales_minor, 0)).toBe(z.period_sales_total_minor);
  expect(z.period_sales_total_minor).toBe(3500);
});

it('11 excludes a split sale from another session', async () => {
  const z = await close([{ ...page(600), sessionId: 'other' }]);
  expect(z.order_ids).toStrictEqual([]);
  expect(z.breakdowns.payment_methods).toStrictEqual({});
  expect(z.breakdowns.transaction_count).toBe(0);
  expect(z.till_expected).toStrictEqual({ cash: 10000 });
  expect(z.period_sales_total_minor).toBe(0);
  expect(z.unsynced_count).toBe(0);
});

it('12 preserves a terminal-only closure', async () => {
  const z = await close([terminal()], 10000, { external: 500 });
  expect(z.breakdowns).toStrictEqual({
    approved_by: null, cashiers: [], held_payments: [], items_sold: 0, left_out: { order_ids: [], payment_ids: [] }, movements: [], opened_by: '7',
    opening_float: { expected_minor: 10000, counted_minor: 10000, variance_minor: 0 },
    payment_methods: { external: five }, refund_count: 0, tax_rates: {}, transaction_count: 1,
  });
  expect(z.period_sales_total_minor).toBe(500);
  expect(z.till_expected).toStrictEqual({ cash: 10000, external: 500 });
  expect(z.variance).toStrictEqual({ cash: 0, external: 0 });
});

async function liveTerms(orders: PosOrder[], salesCount = orders.length) {
  for (const order of orders) await db.pos_orders.insert(order);
  const { result, unmount } = renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders, register: db.register_sessions,
    storeKey: 'store', registerId: 'register', enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
  }));
  await waitFor(() => {
    expect(result.current.terms).not.toBeNull();
    expect(result.current.salesCount).toBe(salesCount);
  });
  const terms = result.current.terms!;
  unmount();
  return terms;
}

it('4 key separates the external gateway from the till card live and on the Z', async () => {
  const orders = [page(0, { method: 'external', title: 'Gateway' }), terminal()];
  expect(reportOrderFromPosOrder(orders[0]).payments).toStrictEqual([
    { method: 'external:external', label: 'Gateway', amountMinor: 1000 },
  ]);
  const terms = await liveTerms(orders);
  expect(terms.pageTenders).toStrictEqual({ 'external:external': { amountMinor: 1000, count: 1, name: 'Gateway' } });
  expect(terms.otherTenders).toStrictEqual({ external: { amountMinor: 500, count: 1 } });
  expect({ ...takingsByMethod(orders, sessionId) }).toStrictEqual({
    external: { amountMinor: 500, count: 1 }, 'external:external': { amountMinor: 1000, count: 1 },
  });
  const z = await close(orders, 10000, { external: 500 });
  expect(z.breakdowns.payment_methods).toStrictEqual({
    external: five, 'external:external': { sales_minor: 1000, refunds_minor: 0, name: 'Gateway' },
  });
  expect(z.till_expected).toStrictEqual({ cash: 10000, external: 500 });
  expect(z.expected).toStrictEqual({ cash: 10000, external: 500 });
  expect(z.variance).toStrictEqual({ cash: 0, external: 0 });
});

it('7 key excludes a cancelled page card sale from live tenders, takings and the Z', async () => {
  const orders: PosOrder[] = [{ ...page(), storeSettlement: { kind: 'cancel', state: 'done', attemptId: 'cancel', at: now } }];
  expect(await liveTerms(orders, 0)).not.toHaveProperty('pageTenders');
  expect({ ...takingsByMethod(orders, sessionId) }).toStrictEqual({});
  const z = await close(orders);
  expect(z.breakdowns.payment_methods).toStrictEqual({});
  expect(z.period_sales_total_minor).toBe(0);
  expect(z.breakdowns.transaction_count).toBe(0);
});

it.each([0, 600])('13 separates live page tenders with %i cash', async (cash) => {
  const terms = await liveTerms([page(cash)]);
  expect(terms.sessionSalesMinor).toBe(1000);
  expect(terms.pageTenders).toStrictEqual({ 'external:stripe': { amountMinor: 1000 - cash, count: 1, name: 'Card (Stripe)' } });
  expect(terms.expected).toStrictEqual({ cash: 10000 + cash });
  expect(terms.otherTenders).toStrictEqual({});
});

it('14 omits live page tenders without page payments', async () => {
  const terms = await liveTerms([terminal()]);
  expect(terms).not.toHaveProperty('pageTenders');
  expect(terms.sessionSalesMinor).toBe(500);
  expect(terms.otherTenders).toStrictEqual({ external: { amountMinor: 500, count: 1 } });
  expect(terms.expected).toStrictEqual({ cash: 10000, external: 500 });
});
