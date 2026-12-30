import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, assert, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import { orderDraftSchema } from '../order/order-drafts';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { addPosRefundCollection } from '../refund/open';
import type { PosRefund, PosRefundCollection } from '../refund/pos-refund';
import { buildClosureDocument, buildXReportDocument, createClosureContext } from './closure-document';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { openSession, type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection } from './session-store';
import { useRegisterSession, type UseRegisterSessionOptions } from './use-register-session';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection; closures: ClosureCollection;
  pos_orders: RxCollection<PosOrder>; pos_refunds: PosRefundCollection; order_drafts: RxCollection;
}>;
let sessionId: string;
beforeEach(async () => {
  const created: RxDatabase = await createRxDatabase({
    name: `xreportmethods${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema },
    order_drafts: { schema: orderDraftSchema },
  });
  await addPosOrderCollection(created);
  await addPosRefundCollection(created);
  db = created as unknown as typeof db;
  await ensureRegister(db.register_sessions, 'web');
  sessionId = (await openSession(db.register_sessions, {
    registerId: 'register', storeKey: 'store', expectedFloatMinor: 10000, countedFloatMinor: 10000,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 22 },
  })).id;
});
afterEach(async () => {
  cleanup();
  await db.remove();
});

const now = '2026-12-22T11:00:00Z';
const name = 'Card (Stripe)';
const context = { currency: 'EUR', store: {}, locale: 'en-US', timezone: 'UTC', printedAt: now };

function sale(id: string, payments: PosOrder['payments'], total: number): PosOrder {
  return {
    id, saleId: id, currency: 'EUR', createdAt: now, updatedAt: now, sessionId,
    lines: [], payments, customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    subtotalMinor: total, discountMinor: 0, taxMinor: 0, totalMinor: total, commandId: id, syncStatus: 'pending',
  };
}
const tillCash = (amountMinor = 1000) => sale('till', [{ id: 'cash', method: 'cash', amountMinor }], amountMinor);

/** A sale paid on the store's page: cash on delivery into this drawer, or a gateway's card. */
function page(amountMinor: number, method = 'stripe') {
  const drawer = method === 'cod';
  const applied = applyOrderPayRecord({ ...sale('page', [], amountMinor), serverRefs: { orderId: 'store-page', totalMinor: amountMinor } }, {
    attemptId: 'attempt', saleId: 'page', storeOrderId: 'store-page', currency: 'EUR', paidAt: now,
    readTotalMinor: amountMinor, storeTotalMinor: amountMinor, paidMinor: amountMinor, drawerMinor: drawer ? amountMinor : 0,
    payments: [{ id: 'p1', method, ...(drawer ? {} : { title: name }), amountMinor, drawer }],
  }, { registerId: 'register', openSessionId: sessionId });
  assert(applied.kind === 'applied');
  return applied.order;
}

function refund(byMethod: Record<string, number>, orderId = 'store-page', ownPaymentMinor = 0): PosRefund {
  const totalMinor = Object.values(byMethod).reduce((sum, amount) => sum + amount, ownPaymentMinor);
  const commandId = '019d0e2e-0000-7000-8000-000000000001';
  return {
    id: 'refund', commandId, orderId, sessionId, registerId: 'register', status: 'applied', createdAt: now, updatedAt: now,
    envelope: {
      id: commandId, type: 'order.refund', version: 1, createdAt: now, deviceId: 'till', attempt: 1,
      payload: { clientRefundId: 'refund', orderId, sessionId, registerId: 'register', createdAt: now, lines: [],
        shippingMinor: totalMinor, adjustmentMinor: 0, totalMinor, destination: 'original_method', reason: 'Return' },
    },
    result: { byMethod, totalMinor, refunds: [], ...(ownPaymentMinor ? { ownPaymentMinor } : {}) },
  };
}

async function open(orders: PosOrder[], row?: PosRefund, liveSale: UseRegisterSessionOptions['liveSale'] = null) {
  for (const order of orders) await db.pos_orders.insert(order);
  if (row) await db.pos_refunds.insert(row);
  const { result } = renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, refunds: db.pos_refunds, drafts: db.order_drafts, liveSale,
    storeKey: 'store', registerId: 'register', enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, currency: 'EUR',
  }));
  await waitFor(() => expect(result.current.terms).not.toBeNull());
  return result;
}

/** Reads the X report's lines, closes the same session, and holds the stored Z and its document to them. */
async function sameAsZ(result: Awaited<ReturnType<typeof open>>, lines: Awaited<ReturnType<typeof open>>['current']['paymentMethods']) {
  const { paymentMethods, session, expected } = result.current;
  assert(session);
  expect(paymentMethods).toStrictEqual(lines);
  const x = buildXReportDocument(session, createClosureContext({ ...context, expected, paymentMethods })).closure;
  await act(async () => { await result.current.actions.closeSession({ counted: expected }); });
  const row = (await db.closures.findOne(sessionId).exec(true)).toMutableJSON();
  expect(row.breakdowns.payment_methods).toStrictEqual(paymentMethods);
  expect(Object.keys(row.breakdowns.payment_methods as object)).toEqual(Object.keys(paymentMethods));
  const z = buildClosureDocument(row, createClosureContext(context)).closure;
  expect(x.breakdowns.payment_methods).toStrictEqual(z.breakdowns.payment_methods);
  expect(x).toMatchObject({ has_payment_methods: Object.keys(lines).length > 0 });
  expect(z).toMatchObject({ has_payment_methods: Object.keys(lines).length > 0 });
  return x.breakdowns.payment_methods;
}

it('X1 a cash sale is the cash line', async () => {
  const printed = await sameAsZ(await open([tillCash()]), { cash: { sales_minor: 1000, refunds_minor: 0 } });
  expect(printed).toMatchObject([{ method: 'cash', sales: '10.00', refunds: '0.00' }]);
});

it('X2 a page card sale has its own line with its title', async () => {
  const printed = await sameAsZ(await open([page(1200)]), { 'external:stripe': { sales_minor: 1200, refunds_minor: 0, name } });
  expect(printed).toMatchObject([{ method: 'external:stripe', name, sales: '12.00', refunds: '0.00' }]);
});

it('X3 page cash and till cash are one cash line', async () => {
  const printed = await sameAsZ(await open([page(500, 'cod'), tillCash()]), { cash: { sales_minor: 1500, refunds_minor: 0 } });
  expect(printed).toMatchObject([{ method: 'cash', sales: '15.00', refunds: '0.00' }]);
});

it("X4 an own refund through the page method is on that method's line", async () => {
  const printed = await sameAsZ(await open([page(1200)], refund({ stripe: 300 })),
    { 'external:stripe': { sales_minor: 1200, refunds_minor: 300, name } });
  expect(printed).toMatchObject([{ method: 'external:stripe', name, sales: '12.00', refunds: '3.00' }]);
});

it('X5 a late refund of page card money adds no line', async () => {
  const row = refund({ stripe: 300 });
  row.envelope.payload.sessionId = 'earlier';
  const result = await open([{ ...page(1200), sessionId: 'earlier' }, tillCash()], { ...row, sessionId: 'earlier', appliedSessionId: sessionId });
  expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: -300, count: 1, name } });
  await sameAsZ(result, { cash: { sales_minor: 1000, refunds_minor: 0 } });
});

it("X6 a page method id with a dot has the Z's escaped key and the readable title", async () => {
  const printed = await sameAsZ(await open([page(1200, 'my.gate')], refund({ 'my.gate': 300 })),
    { 'external:my%2Egate': { sales_minor: 1200, refunds_minor: 300, name } });
  expect(printed).toMatchObject([{ method: 'external:my%2Egate', name, sales: '12.00', refunds: '3.00' }]);
});

it("X7 a parked draft's cash leg taken in this session is in cash", async () => {
  await db.order_drafts.insert({ id: 'parked', data: JSON.stringify({ payments: [
    { id: 'here', method: 'cash', amountMinor: 400, sessionId }, { id: 'there', method: 'cash', amountMinor: 70, sessionId: 'earlier' },
  ] }) });
  await sameAsZ(await open([tillCash()]), { cash: { sales_minor: 1400, refunds_minor: 0 } });
});

it("X7 the live sale's leg taken in this session is in its method", async () => {
  const takenLegs = [{ id: 'live', method: 'external' as const, amountMinor: 250, sessionId }];
  await sameAsZ(await open([tillCash()], undefined, () => ({ takenLegs, saving: false, saleId: 'live' })),
    { cash: { sales_minor: 1000, refunds_minor: 0 }, external: { sales_minor: 250, refunds_minor: 0 } });
});

it('X8 no sales gives no lines', async () => {
  expect(await sameAsZ(await open([]), {})).toEqual([]);
});

it('X9 paymentMethods wins over breakdowns.payment_methods', async () => {
  const { session, paymentMethods } = (await open([page(1200)])).current;
  assert(session);
  const breakdowns = { register_name: 'Till 1', payment_methods: { cash: { method: 'cash', sales: '99.00', refunds: '0.00' } } };
  const { breakdowns: printed } = buildXReportDocument(session, createClosureContext({ ...context, breakdowns, paymentMethods })).closure;
  expect(printed.payment_methods).toMatchObject([{ method: 'external:stripe', name, sales: '12.00', sales_display: '€12.00' }]);
  expect(printed.payment_methods).toHaveLength(1);
  expect(printed.labels).toMatchObject({ register_name: 'Till 1' });
  const none = buildXReportDocument(session, createClosureContext({ ...context, breakdowns, paymentMethods: {} })).closure;
  expect(none).toMatchObject({ has_payment_methods: false, breakdowns: { payment_methods: [] } });
});

it('X10 without paymentMethods the document keeps the lines of its breakdowns, in decimals', async () => {
  const { session } = (await open([page(1200)])).current;
  assert(session);
  const lines = { cash: { method: 'cash', sales: '99.00', refunds: '1.00' } };
  const { closure } = buildXReportDocument(session, createClosureContext({ ...context, breakdowns: { payment_methods: lines } }));
  expect(closure.breakdowns.payment_methods).toStrictEqual([
    { method: 'cash', name: 'cash', sales: '99.00', refunds: '1.00', sales_display: '€99.00', refunds_display: '€1.00' },
  ]);
  const bare = buildXReportDocument(session, createClosureContext(context)).closure;
  expect(bare).toMatchObject({ has_payment_methods: false, breakdowns: { payment_methods: [] } });
});

it("X11 a refund of only the sale's own unsent payment adds no line", async () => {
  await sameAsZ(await open([tillCash()], refund({ external: 0 }, 'till', 300)), { cash: { sales_minor: 1000, refunds_minor: 0 } });
});

it('X12 a refused sale of this session keeps its cash here when its later order is only carried here', async () => {
  const refused: PosOrder = { ...sale('refused', [{ id: 'old', method: 'cash', amountMinor: 700 }], 700), syncStatus: 'rejected' };
  const successor: PosOrder = { ...sale('successor', [{ id: 'old', method: 'cash', amountMinor: 700, sessionId }], 700),
    syncStatus: 'applied', saleId: 'refused', sessionId: 'other', toCheckSessionId: sessionId };
  await sameAsZ(await open([refused, successor, tillCash()]), { cash: { sales_minor: 1700, refunds_minor: 0 } });
});

it('returns no lines without a session', () => {
  const { result } = renderHook(() => useRegisterSession({
    sessions: null, movements: null, closures: null, orders: null, register: null, drafts: null, liveSale: null,
    storeKey: 'store', registerId: null, enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false,
  }));
  expect(result.current.paymentMethods).toEqual({});
});
