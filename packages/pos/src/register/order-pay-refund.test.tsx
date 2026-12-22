import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, assert, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { addPosRefundCollection } from '../refund/open';
import type { PosRefund, PosRefundCollection } from '../refund/pos-refund';
import { buildClosureDocument, createClosureContext } from './closure-document';
import { splitPageRefunds } from './page-refunds';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type Closure } from './schemas';
import { openSession, type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection } from './session-store';
import { useRegisterSession } from './use-register-session';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection;
  closures: ClosureCollection; pos_orders: RxCollection<PosOrder>; pos_refunds: PosRefundCollection;
}>;
let sessionId: string;
beforeEach(async () => {
  const created: RxDatabase = await createRxDatabase({
    name: `pagerefund${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema },
  });
  await addPosOrderCollection(created);
  await addPosRefundCollection(created);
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
const name = 'Card (Stripe)';
const counted = { cash: 10000, external: 500 };
const till = { sales_minor: 500, refunds_minor: 0 };
const stripe = { sales_minor: 1000, refunds_minor: 300, name };
const context = createClosureContext({ currency: 'EUR', store: {}, locale: 'en-US', timezone: 'UTC' });

function sale(id: string, payments: PosOrder['payments'], total: number): PosOrder {
  return {
    id, saleId: id, currency: 'EUR', createdAt: now, updatedAt: now, sessionId,
    lines: [], payments, customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    subtotalMinor: total, discountMinor: 0, taxMinor: 0, totalMinor: total, commandId: id, syncStatus: 'pending',
  };
}

function page(cash = 0, method = 'stripe') {
  const applied = applyOrderPayRecord({ ...sale('page', [], 1000), serverRefs: { orderId: 'store-page', totalMinor: 1000 } }, {
    attemptId: 'attempt', saleId: 'page', storeOrderId: 'store-page', currency: 'EUR', paidAt: now,
    readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000, drawerMinor: cash,
    payments: [
      ...(cash ? [{ id: 'p1', method: 'cod', amountMinor: cash, drawer: true }] : []),
      ...(cash < 1000 ? [{ id: 'p2', method, title: name, amountMinor: 1000 - cash, drawer: false }] : []),
    ],
  }, { registerId: 'register', openSessionId: sessionId });
  assert(applied.kind === 'applied');
  return applied.order;
}

const terminal = () => sale('terminal', [{ id: 'till', method: 'external', amountMinor: 500 }], 500);

function refund(byMethod: Record<string, number>, orderId = 'store-page', ownPaymentMinor = 0,
  pageMethods?: NonNullable<PosRefund['result']>['pageMethods']): PosRefund {
  const totalMinor = Object.values(byMethod).reduce((sum, amount) => sum + amount, ownPaymentMinor);
  const commandId = '019d0e2e-0000-7000-8000-000000000001';
  return {
    id: 'refund', commandId, orderId, sessionId, registerId: 'register', status: 'applied', createdAt: now, updatedAt: now,
    envelope: {
      id: commandId, type: 'order.refund', version: 1, createdAt: now, deviceId: 'till', attempt: 1,
      payload: { clientRefundId: 'refund', orderId, sessionId, registerId: 'register', createdAt: now, lines: [],
        shippingMinor: totalMinor, adjustmentMinor: 0, totalMinor, destination: 'original_method', reason: 'Return' },
    },
    result: { byMethod, totalMinor, refunds: [], ...(ownPaymentMinor ? { ownPaymentMinor } : {}), ...(pageMethods ? { pageMethods } : {}) },
  };
}

function late(method = 'stripe') {
  const row = refund({ [method]: 300 }, 'earlier-store');
  row.envelope.payload.sessionId = 'earlier';
  return { ...row, sessionId: 'earlier', appliedSessionId: sessionId };
}

async function live(row: PosRefund | null, orders = [page(), terminal()], varianceThreshold?: number) {
  for (const order of orders) await db.pos_orders.insert(order);
  if (row) await db.pos_refunds.insert(row);
  const { result } = renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, refunds: db.pos_refunds, varianceThreshold,
    storeKey: 'store', registerId: 'register', enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
  }));
  await waitFor(() => expect(result.current.terms).not.toBeNull());
  return result;
}

async function close(result: Awaited<ReturnType<typeof live>>, expected = counted) {
  expect(result.current.terms?.expected).toEqual(expected);
  const variance = { cash: counted.cash - expected.cash, external: counted.external - expected.external };
  await act(async () => {
    expect(await result.current.actions.closureVariance(counted)).toEqual(variance);
    await result.current.actions.closeSession({ counted });
  });
  const z = (await db.closures.findOne(sessionId).exec(true)).toMutableJSON();
  expect(z.till_expected).toEqual(expected);
  expect(z.expected).toEqual(expected);
  expect(z.counted).toEqual(counted);
  expect(z.variance).toEqual(variance);
  return z;
}

function printedRefund(z: Closure) {
  expect(buildClosureDocument(z, context).closure.breakdowns.payment_methods).toContainEqual(
    expect.objectContaining({ method: 'external:stripe', name, refunds: '3.00', refunds_display: '€3.00' }));
}

async function partial(row: PosRefund) {
  const result = await live(row);
  expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: 700, count: 2, name } });
  expect(result.current.terms?.otherTenders).toEqual({ external: { amountMinor: 500, count: 1 } });
  expect(result.current.terms?.sessionSalesMinor).toBe(1200);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': stripe });
  expect(z.period_refunds_total_minor).toBe(300);
  expect(z.breakdowns.refund_ids).toEqual(['refund']);
  return z;
}

it('1 refund by gateway id lowers the page line', async () => {
  printedRefund(await partial(refund({ stripe: 300 })));
});

it('2 refund by external follows the client order id', async () => {
  const row = refund({ external: 300 }, 'remote');
  row.envelope.payload.clientOrderId = 'page';
  await partial(row);
});

it('3 refund of an own payment stays on the page line', async () => {
  await partial(refund({}, 'store-page', 300));
});

it('3 refund combines named, unmapped and own amounts for one leg without changing the source', () => {
  const row = refund({ stripe: 50, 'external:stripe': 100, other: 75 }, 'store-page', 75);
  const split = splitPageRefunds([row], [page()]);
  expect(split.pageRefundRows).toEqual([{ refund_id: row.id, session_id: sessionId, late: false,
    method_id: 'external:stripe', name, amountMinor: 300 }]);
  expect(split.refunds[0].result).toEqual({ byMethod: {}, totalMinor: 300, refunds: [] });
  expect(row.result).toEqual({ byMethod: { stripe: 50, 'external:stripe': 100, other: 75 }, totalMinor: 300, refunds: [], ownPaymentMinor: 75 });
});

it('4 refund in full leaves a zero page balance', async () => {
  const result = await live(refund({ stripe: 1000 }));
  expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: 0, count: 2, name } });
  expect(result.current.terms?.sessionSalesMinor).toBe(500);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': { ...stripe, refunds_minor: 1000 } });
  expect(z.period_refunds_total_minor).toBe(1000);
});

it('5 refund here follows an earlier sale when it becomes available', async () => {
  const result = await live(refund({ stripe: 300 }), [terminal()]);
  expect(result.current.terms?.pageTenders).toBeUndefined();
  await act(async () => { await db.pos_orders.insert({ ...page(), sessionId: 'earlier' }); });
  await waitFor(() => expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: -300, count: 1, name } }));
  expect(result.current.terms?.sessionSalesMinor).toBe(200);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': { ...stripe, sales_minor: 0 } });
  expect(z.period_sales_total_minor).toBe(500);
  expect(z.period_refunds_total_minor).toBe(300);
  printedRefund(z);
});

it('6 refund applied late changes the page balance outside period totals', async () => {
  const result = await live(null, [{ ...page(), sessionId: 'earlier', storeOrderId: 'earlier-store' }, terminal()]);
  await act(async () => { await db.pos_refunds.insert(late()); });
  await waitFor(() => expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: -300, count: 1, name } }));
  expect(result.current.terms?.sessionSalesMinor).toBe(500);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till });
  expect(z.breakdowns.late_refunds).toEqual([expect.objectContaining({ by_method: { 'external:stripe': 300 }, amount_minor: 300 })]);
  expect(z.period_refunds_total_minor).toBe(0);
  expect(z.breakdowns.refund_ids).toEqual([]);
  expect(buildClosureDocument(z, context).closure.late_refunds).toMatchObject([
    { by_method: { 'external:stripe': '3.00' }, amount: '3.00', amount_display: '€3.00' },
  ]);
});

it('7 refund handed out in cash lowers drawer cash', async () => {
  const row = refund({ cash: 300 });
  row.envelope.payload.destination = 'cash';
  const result = await live(row);
  expect(result.current.terms?.cashRefunds).toEqual({ amountMinor: 300, count: 1 });
  const z = await close(result, { cash: 9700, external: 500 });
  expect(z.breakdowns.payment_methods).toEqual({
    external: till, cash: { sales_minor: 0, refunds_minor: 300 }, 'external:stripe': { ...stripe, refunds_minor: 0 },
  });
});

it.each(['cod', 'external:cod', 'cash:cod'])('8 refund by %s joins page cash', async (key) => {
  const result = await live(refund({ [key]: 300 }), [page(1000), terminal()]);
  expect(result.current.terms?.cashRefunds).toEqual({ amountMinor: 300, count: 1 });
  expect(result.current.terms?.pageTenders).toBeUndefined();
  const z = await close(result, { cash: 10700, external: 500 });
  expect(z.breakdowns.payment_methods).toEqual({ external: till, cash: { sales_minor: 1000, refunds_minor: 300 } });
  expect(z.period_refunds_total_minor).toBe(300);
});

it('9 refund splits between page cash and card', async () => {
  const result = await live(refund({ cod: 600, stripe: 400 }), [page(600), terminal()]);
  expect(result.current.terms?.cashRefunds).toEqual({ amountMinor: 600, count: 1 });
  expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: 0, count: 2, name } });
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({
    external: till, cash: { sales_minor: 600, refunds_minor: 600 }, 'external:stripe': { sales_minor: 400, refunds_minor: 400, name },
  });
  expect(z.period_refunds_total_minor).toBe(1000);
});

it('10 refund for a gateway named external stays separate from the terminal', async () => {
  const result = await live(refund({ external: 300 }), [page(0, 'external'), terminal()]);
  expect(result.current.terms?.pageTenders).toEqual({ 'external:external': { amountMinor: 700, count: 2, name } });
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:external': stripe });
});

it.each([false, true])('11 refund escapes the gateway once on the Z (late %s)', async (isLate) => {
  const method = 'my.gate%way';
  const order = page(0, method);
  const result = isLate
    ? await live(late(method), [{ ...order, sessionId: 'earlier', storeOrderId: 'earlier-store' }, terminal()])
    : await live(refund({ [method]: 300 }), [order, terminal()]);
  expect(result.current.terms?.pageTenders).toEqual({
    'external:my.gate%way': { amountMinor: isLate ? -300 : 700, count: isLate ? 1 : 2, name },
  });
  const z = await close(result);
  if (isLate) {
    expect(z.breakdowns.payment_methods).toEqual({ external: till });
    expect(z.breakdowns.late_refunds).toEqual([expect.objectContaining({ by_method: { 'external:my%2Egate%25way': 300 }, amount_minor: 300 })]);
  } else {
    expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:my%2Egate%25way': stripe });
  }
  expect(z.period_refunds_total_minor).toBe(isLate ? 0 : 300);
});

it.each([[12, 'terminal'], [13, 'unknown']] as const)('%i refund of %s stays on the till card', async (_, id) => {
  const result = await live(refund({ external: 200 }, id));
  const z = await close(result, { cash: 10000, external: 300 });
  expect(z.breakdowns.payment_methods).toEqual({
    external: { ...till, refunds_minor: 200 }, 'external:stripe': { ...stripe, refunds_minor: 0 },
  });
  expect(z.period_refunds_total_minor).toBe(200);
});

it('14 refund names both the page and till card on one order', async () => {
  const order = page();
  const result = await live(refund({ stripe: 300, external: 100 }), [{
    ...order, payments: [...order.payments, ...terminal().payments], totalMinor: 1500, subtotalMinor: 1500,
  }]);
  const z = await close(result, { cash: 10000, external: 400 });
  expect(z.breakdowns.payment_methods).toEqual({ external: { ...till, refunds_minor: 100 }, 'external:stripe': stripe });
  expect(z.period_refunds_total_minor).toBe(400);
});

it('14 refund of the page payment stays on the Z beside an own payment it cannot place', async () => {
  const order = page();
  order.payments.push(...terminal().payments);
  const z = await close(await live(refund({ 'external:stripe': 300 }, 'store-page', 25), [order]));
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': stripe });
  expect(z.period_refunds_total_minor).toBe(300);
  expect(z.breakdowns.refund_ids).toEqual(['refund']);
});

it('14 refund of the page payment stays with the late refunds beside an own payment it cannot place', async () => {
  const order = { ...page(), sessionId: 'earlier', storeOrderId: 'earlier-store' };
  order.payments.push({ ...terminal().payments[0], sessionId: 'earlier' });
  const row = late('external:stripe');
  const z = await close(await live({ ...row, result: { ...row.result!, ownPaymentMinor: 25 } }, [order, terminal()]));
  expect(z.breakdowns.late_refunds).toEqual([expect.objectContaining({ by_method: { 'external:stripe': 300 }, amount_minor: 300 })]);
  expect(z.period_refunds_total_minor).toBe(0);
});

it('14 refund keeps external on the till beside a gateway named external and preserves other keys', () => {
  const order = page(0, 'external');
  order.payments.push(...terminal().payments);
  const tillOnly = refund({ external: 100 });
  const mixed = refund({ 'external:external': 300, external: 100, ['__proto__']: 50 }, 'store-page', 25);
  const split = splitPageRefunds([tillOnly, mixed], [order]);
  expect(split.refunds[0]).toBe(tillOnly);
  expect(split.refunds[1].result?.byMethod).toEqual({ external: 100, ['__proto__']: 50 });
  expect(split.refunds[1].result?.ownPaymentMinor).toBe(25);
  expect(split.pageRefundRows).toMatchObject([{ method_id: 'external:external', amountMinor: 300 }]);
});

it('15 refund of an own page payment includes the whole tax', async () => {
  const z = await partial({ ...refund({}, 'store-page', 300),
    tax: { taxMinor: 50, rates: [{ code: 'VAT', ratePpm: 200000, netMinor: 250, taxMinor: 50 }] } });
  expect(z.breakdowns.refunds_tax_minor).toBe(50);
  expect(z.breakdowns).not.toHaveProperty('refunds_tax_partial');
});

it('16 refund still pending changes no figure', async () => {
  const result = await live({ ...refund({ stripe: 300 }), status: 'pending' });
  expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: 1000, count: 1, name } });
  expect(result.current.terms?.sessionSalesMinor).toBe(1500);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': { ...stripe, refunds_minor: 0 } });
  expect(z.period_sales_total_minor).toBe(1500);
  expect(z.period_refunds_total_minor).toBe(0);
  expect(z.breakdowns.pending_refund_ids).toEqual(['refund']);
});

it.each(['page', 'store-page'])('17 refund of an admin-rejected page sale by %s leaves the Z with the sale', async (id) => {
  const result = await live(refund({ stripe: 300 }, id), [{ ...page(), syncStatus: 'rejected',
    error: { code: 'platform_error', message: 'rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } }, terminal()]);
  expect(result.current.terms?.pageTenders).toBeUndefined();
  expect(result.current.terms?.sessionSalesMinor).toBe(500);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till });
  expect(z.period_sales_total_minor).toBe(500);
  expect(z.period_refunds_total_minor).toBe(0);
  expect(z.breakdowns.refund_ids).toEqual([]);
});

it('18 refund keyed external closes at threshold zero without approval', async () => {
  const result = await live(refund({ external: 300 }), [page(), terminal()], 0);
  const z = await close(result);
  expect(z.breakdowns.approved_by).toBeNull();
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': stripe });
});

it('19 refund keyed external follows the page payment carried over on a reopened order', async () => {
  const reopened = sale('reopened', [
    { id: 'store', method: 'external', storePaymentId: 'p2', amountMinor: 1000 },
    { id: 'cash', method: 'cash', amountMinor: 200 },
  ], 1200);
  const result = await live(refund({ external: 300 }), [page(), { ...reopened, storeOrderId: 'store-page' }, terminal()]);
  expect(result.current.terms?.pageTenders?.['external:stripe'].amountMinor).toBe(700);
  await act(async () => {
    await result.current.actions.closeSession({ counted: { cash: 10200, external: 500 } });
  });
  const z = (await db.closures.findOne(sessionId).exec(true)).toMutableJSON();
  expect(z.breakdowns.payment_methods).toEqual({
    external: till, cash: { sales_minor: 200, refunds_minor: 0 }, 'external:stripe': stripe,
  });
  expect(z.expected.external).toBe(500);
  expect(z.variance).toEqual({ cash: 0, external: 0 });
});

it.each([[20, 'p2', 'external'], [21, 'p3', 'cash']] as const)(
  '%i refund stays on external with store payment %s and till method %s', (_, storePaymentId, method) => {
    const reopened = sale('reopened', [
      { id: 'store', method: 'external', storePaymentId, amountMinor: 1000 },
      { id: 'additional', method, amountMinor: 200 },
    ], 1200);
    const row = refund({ external: 300 });
    const split = splitPageRefunds([row], [page(), { ...reopened, storeOrderId: 'store-page' }, terminal()]);
    expect(split.refunds[0].result?.byMethod).toEqual({ external: 300 });
    expect(split.pageRefundRows).toEqual([]);
  },
);

it('22 refund keyed external on a page order with two gateways comes off the first one, and the totals hold', () => {
  const applied = applyOrderPayRecord({ ...sale('page', [], 2000), serverRefs: { orderId: 'store-page', totalMinor: 2000 } }, {
    attemptId: 'attempt', saleId: 'page', storeOrderId: 'store-page', currency: 'EUR', paidAt: now,
    readTotalMinor: 2000, storeTotalMinor: 2000, paidMinor: 2000, drawerMinor: 0,
    payments: [
      { id: 'p1', method: 'stripe', title: name, amountMinor: 1200, drawer: false },
      { id: 'p2', method: 'paypal', title: 'PayPal', amountMinor: 800, drawer: false },
    ],
  }, { registerId: 'register', openSessionId: sessionId });
  assert(applied.kind === 'applied');
  const rows = (row: PosRefund) => splitPageRefunds([row], [applied.order]).pageRefundRows
    .map((part) => [part.method_id, part.amountMinor]);
  expect(rows(refund({ paypal: 300 }))).toEqual([['external:paypal', 300]]);
  expect(rows(refund({ stripe: 100, paypal: 300 }))).toEqual([['external:stripe', 100], ['external:paypal', 300]]);
  expect(rows(refund({ external: 300 }))).toEqual([['external:stripe', 300]]);
  expect(rows(refund({}, 'store-page', 300))).toEqual([['external:stripe', 300]]);
});

const pageCard = { methodId: 'stripe', name, cash: false };
const pageMethods = { stripe: pageCard };
const refundOnly = { sales_minor: 0, refunds_minor: 300, name };
const pageCash = { methodId: 'cod', name: 'Cash on delivery', cash: true };
const tax = { taxMinor: 60, rates: [{ code: 'VAT', ratePpm: 200000, netMinor: 300, taxMinor: 60 }] };

it.each([
  ['remote', { stripe: 200 }, pageMethods, counted],
  ['remote', { cod: 200 }, { cod: pageCash }, { cash: 9800, external: 500 }],
  ['remote', { stripe: 200 }, undefined, { ...counted, stripe: -200 }],
  ['store-page', { stripe: 200 }, undefined, counted],
] as const)('counts only the till share of refund tax for %s with %j and statement %j', async (orderId, amounts, methods, expected) => {
  const order = orderId === 'store-page' ? page() : terminal();
  if (orderId === 'store-page') order.payments.push(...terminal().payments);
  const row = refund(amounts, orderId, 160, methods);
  const z = await close(await live({ ...row, tax }, [order]), expected);
  expect(z.period_refunds_total_minor).toBe(200);
  expect(z.breakdowns.refund_count).toBe(1);
  expect(z.breakdowns.refunds_tax_minor).toBe(33);
  expect(z.breakdowns.tax_rates).toEqual({
    '200000:VAT': expect.objectContaining({ net_minor: -167, tax_minor: -33, gross_minor: -200 }),
  });
});

it('counts only the page share of a late refund and its tax outside the period', async () => {
  const row = refund({ stripe: 200 }, 'earlier-store', 160, pageMethods);
  row.envelope.payload.sessionId = 'earlier';
  const result = await live({ ...row, tax, sessionId: 'earlier', appliedSessionId: sessionId }, [terminal()]);
  const z = await close(result);
  expect(z.period_refunds_total_minor).toBe(0);
  expect(z.breakdowns.refunds_tax_minor ?? 0).toBe(0);
  expect(z.breakdowns.tax_rates).toEqual({});
  expect(z.breakdowns.late_refunds).toMatchObject([{
    by_method: { 'external:stripe': 200 }, amount_minor: 200, tax_minor: 33,
    tax_rates: [{ rate_ppm: 200000, code: 'VAT', net_minor: 167, tax_minor: 33 }],
  }]);
});

it('counts only the drawer share of refund tax for local page cash beside an own payment', async () => {
  const row = refund({ cod: 200 }, 'store-page', 160);
  const z = await close(await live({ ...row, tax }, [page(1000), terminal()]), { cash: 10800, external: 500 });
  expect(z.period_refunds_total_minor).toBe(200);
  expect(z.breakdowns.refunds_tax_minor).toBe(33);
  expect(z.breakdowns.tax_rates).toEqual({
    '200000:VAT': expect.objectContaining({ net_minor: -167, tax_minor: -33, gross_minor: -200 }),
  });
});

it('keeps cash rounding out of the tax share beside a page amount and an own payment', async () => {
  const row = refund({ cash: 102, stripe: 100 }, 'remote', 160, pageMethods);
  const envelope = { ...row.envelope, version: 2, payload: { ...row.envelope.payload, cashRoundingMinor: 2 } } as PosRefund['envelope'];
  const z = await close(await live({ ...row, envelope, tax }, [terminal()]), { cash: 9898, external: 500 });
  expect(z.period_refunds_total_minor).toBe(202);
  expect(z.breakdowns.refunds_tax_minor).toBe(33);
  expect(z.breakdowns.tax_rates).toEqual({
    '200000:VAT': expect.objectContaining({ net_minor: -167, tax_minor: -33, gross_minor: -200 }),
  });
});

it('leaves an own refund with a zero page amount and its tax off the Z', async () => {
  const row = refund({ stripe: 0 }, 'remote', 360, pageMethods);
  const z = await close(await live({ ...row, tax }, [terminal()]));
  expect(z.period_refunds_total_minor).toBe(0);
  expect(z.breakdowns.refund_count).toBe(0);
  expect(z.breakdowns.refund_ids).toEqual([]);
  expect(z.breakdowns.refunds_tax_minor ?? 0).toBe(0);
  expect(z.breakdowns.tax_rates).toEqual({});
});

it('leaves a late refund with a zero page amount out of the late refunds', async () => {
  const row = refund({ stripe: 0 }, 'earlier-store', 360, pageMethods);
  row.envelope.payload.sessionId = 'earlier';
  const z = await close(await live({ ...row, tax, sessionId: 'earlier', appliedSessionId: sessionId }, [terminal()]));
  expect(z.breakdowns.late_refunds ?? []).toEqual([]);
});

it.each(['remote', 'store-page'])('counts the whole refund tax for a page-only refund on %s', async (orderId) => {
  const local = orderId === 'store-page';
  const row = local ? refund({}, orderId, 360) : refund({ stripe: 360 }, orderId, 0, pageMethods);
  const z = await close(await live({ ...row, tax }, local ? [page(), terminal()] : [terminal()]));
  expect(z.period_refunds_total_minor).toBe(360);
  expect(z.breakdowns.payment_methods).toMatchObject({ 'external:stripe': { refunds_minor: 360 } });
  expect(z.breakdowns.refunds_tax_minor).toBe(60);
  expect(z.breakdowns.tax_rates).toEqual({
    '200000:VAT': expect.objectContaining({ net_minor: -300, tax_minor: -60, gross_minor: -360 }),
  });
});

const unrefunded = { ...stripe, refunds_minor: 0 };
it.each([
  ['external', true, { external: { ...pageCard, name: 'Store title' } }, counted, { external: till, 'external:stripe': stripe }],
  ['external', true, undefined, { cash: 10000, external: 200 },
    { external: { ...till, refunds_minor: 300 }, 'external:stripe': unrefunded }],
  ['cod', false, { cod: pageCash }, { cash: 9700, external: 500 },
    { external: till, 'external:stripe': unrefunded, cash: { sales_minor: 0, refunds_minor: 300 } }],
  ['paypal', false, { paypal: { methodId: 'paypal', name: 'PayPal', cash: false } }, counted,
    { external: till, 'external:stripe': unrefunded, 'external:paypal': { ...refundOnly, name: 'PayPal' } }],
  ['paypal', false, undefined, counted, { external: till, 'external:stripe': stripe }],
  ['stripe', false, { stripe: { ...pageCard, name: 'Other', cash: true } }, counted, { external: till, 'external:stripe': stripe }],
] as const)('matches %s beside a local page card (till card on order: %s, statement: %j)', async (key, mixed, methods, expected, lines) => {
  const order = page();
  if (mixed) order.payments.push(...terminal().payments);
  const row = refund({ [key]: 300 }, 'store-page', 0, methods);
  row.tax = { taxMinor: 50, rates: [{ code: 'VAT', ratePpm: 200000, netMinor: 250, taxMinor: 50 }] };
  if (mixed && methods) {
    expect(splitPageRefunds([row], [order]).pageRefundRows).toMatchObject([{ method_id: 'external:stripe', name, amountMinor: 300 }]);
  }
  const result = await live(row, mixed ? [order] : [order, terminal()]);
  const z = await close(result, expected);
  expect(z.breakdowns.payment_methods).toEqual(lines);
  expect(z.period_refunds_total_minor).toBe(300);
  expect(z.breakdowns.refunds_tax_minor).toBe(50);
  expect(z.breakdowns.tax_rates).toEqual({
    '200000:VAT': expect.objectContaining({ net_minor: -250, tax_minor: -50, gross_minor: -300 }),
  });
});

it('combines a stated card and an exact key into one local page refund row', () => {
  const order = page();
  order.payments.push(...terminal().payments);
  const row = refund({ external: 200, stripe: 100 }, 'store-page', 0, { external: { ...pageCard, name: 'Store title' } });
  expect(splitPageRefunds([row], [order]).pageRefundRows).toMatchObject([{ method_id: 'external:stripe', name, amountMinor: 300 }]);
});

it('shows a store-reported page refund without the sale in live terms and on the printed Z', async () => {
  const result = await live(refund({ stripe: 300 }, 'remote', 0, pageMethods), [terminal()]);
  expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: -300, count: 1, name } });
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': refundOnly });
  expect(z.period_refunds_total_minor).toBe(300);
  printedRefund(z);
});

it.each(['external', 'external:external'])('keeps a page refund keyed %s off the till card', async (key) => {
  const other = { methodId: 'external', name: 'Other card', cash: false };
  const result = await live(refund({ [key]: 300 }, 'remote', 0, { [key]: other }), [terminal()]);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:external': { ...refundOnly, name: 'Other card' } });
});

it('counts a store-reported cash on delivery refund as drawer cash alone', async () => {
  const cod = { methodId: 'cod', name: 'Cash on delivery', cash: true };
  const result = await live(refund({ cod: 300 }, 'remote', 0, { cod }), [terminal()]);
  const z = await close(result, { cash: 9700, external: 500 });
  expect(z.breakdowns.payment_methods).toEqual({ external: till, cash: { sales_minor: 0, refunds_minor: 300 } });
});

it.each([false, true])('keeps a cash refund in the drawer with a page entry present: %s', async (present) => {
  const row = refund({ cash: 300 }, 'remote', 0, present ? { cash: pageCard } : undefined);
  const result = await live(row, [terminal()]);
  const z = await close(result, { cash: 9700, external: 500 });
  expect(z.breakdowns.payment_methods).toEqual({ external: till, cash: { sales_minor: 0, refunds_minor: 300 } });
});

it('splits a page refund and drawer cash without the sale', async () => {
  const result = await live(refund({ stripe: 200, cash: 100 }, 'remote', 0, pageMethods), [terminal()]);
  const z = await close(result, { cash: 9900, external: 500 });
  expect(z.breakdowns.payment_methods).toEqual({
    external: till, cash: { sales_minor: 0, refunds_minor: 100 }, 'external:stripe': { ...refundOnly, refunds_minor: 200 },
  });
});

it('leaves a store-only payment refund off the Z without a local page leg', async () => {
  const result = await live(refund({}, 'remote', 300), [terminal()]);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till });
  expect(z.period_refunds_total_minor).toBe(0);
});

it('counts external as a terminal refund without a page entry or local sale', async () => {
  const result = await live(refund({ external: 300 }, 'remote'), [terminal()]);
  const z = await close(result, { cash: 10000, external: 200 });
  expect(z.breakdowns.payment_methods).toEqual({ external: { ...till, refunds_minor: 300 } });
});

it('uses the local page leg when the store reports a different name and drawer cash', async () => {
  await partial(refund({ stripe: 300 }, 'store-page', 0, { stripe: { ...pageCard, name: 'Other', cash: true } }));
});

it('uses the store page method when the matching local order has only a till card', async () => {
  const result = await live(refund({ external: 300 }, 'terminal', 0, { external: pageCard }), [terminal()]);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': refundOnly });
});

it('counts a late page refund without its sale in the session that received the answer', async () => {
  const row = late();
  row.result!.pageMethods = pageMethods;
  const result = await live(row, [terminal()]);
  expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: -300, count: 1, name } });
  expect(result.current.terms?.sessionSalesMinor).toBe(500);
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till });
  expect(z.breakdowns.late_refunds).toEqual([expect.objectContaining({ by_method: { 'external:stripe': 300 }, amount_minor: 300 })]);
  expect(z.period_refunds_total_minor).toBe(0);
});

it('P1 adds the till and page amounts under the same late refund key', async () => {
  const row = refund({ 'external:stripe': 100, stripe: 260 }, 'earlier-store', 0, pageMethods);
  row.envelope.payload.sessionId = 'earlier';
  const result = await live({ ...row, tax, sessionId: 'earlier', appliedSessionId: sessionId }, [terminal()]);
  const expected = { ...counted, 'external:stripe': -100 };
  const z = await close(result, expected);
  expect(z.breakdowns.late_refunds).toEqual([expect.objectContaining({
    by_method: { 'external:stripe': 360 }, amount_minor: 360, tax_minor: 60,
  })]);
});

it('P2 keeps a single late page refund under its gateway key', async () => {
  const row = late();
  row.result!.pageMethods = pageMethods;
  const z = await close(await live(row, [terminal()]));
  expect(z.breakdowns.late_refunds).toEqual([expect.objectContaining({
    by_method: { 'external:stripe': 300 }, amount_minor: 300,
  })]);
});

it('P3 omits the zero gateway line beside an own payment refund', async () => {
  const result = await live(refund({ stripe: 0 }, 'remote', 360, pageMethods), [terminal()]);
  expect(result.current.terms?.pageTenders).toBeUndefined();
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till });
});

it('P4 omits the zero gateway line beside a late own payment refund', async () => {
  const row = refund({ stripe: 0 }, 'earlier-store', 360, pageMethods);
  row.envelope.payload.sessionId = 'earlier';
  const result = await live({ ...row, sessionId: 'earlier', appliedSessionId: sessionId }, [terminal()]);
  expect(result.current.terms?.pageTenders).toBeUndefined();
  const z = await close(result);
  expect(z.breakdowns.late_refunds).toBeUndefined();
});

it('P5 counts the cash refund without a zero gateway line', async () => {
  const result = await live(refund({ stripe: 0, cash: 200 }, 'remote', 0, pageMethods), [terminal()]);
  expect(result.current.terms?.pageTenders).toBeUndefined();
  expect(result.current.terms?.cashRefunds).toEqual({ amountMinor: 200, count: 1 });
  const z = await close(result, { cash: 9800, external: 500 });
  expect(z.breakdowns.payment_methods).toEqual({ external: till, cash: { sales_minor: 0, refunds_minor: 200 } });
  expect(z.period_refunds_total_minor).toBe(200);
});

it('P6 keeps the gateway sale when its refund is zero', async () => {
  const result = await live(refund({ stripe: 0 }), [page(), terminal()]);
  expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: 1000, count: 1, name } });
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': unrefunded });
});

it('P7 keeps one page refund when the first key for the gateway has a zero amount', async () => {
  const row = refund({ stripe: 0, external: 100 }, 'remote', 0, { ...pageMethods, external: pageCard });
  const result = await live(row, [terminal()]);
  expect(result.current.terms?.pageTenders).toEqual({ 'external:stripe': { amountMinor: -100, count: 1, name } });
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till, 'external:stripe': { ...refundOnly, refunds_minor: 100 } });
});

it('P8 leaves drawer cash unchanged and adds no line for a zero page cash refund', async () => {
  const result = await live(refund({ cod: 0 }, 'remote', 0, { cod: pageCash }), [terminal()]);
  expect(result.current.terms?.cashRefunds.amountMinor).toBe(0);
  expect(result.current.terms?.pageTenders).toBeUndefined();
  const z = await close(result);
  expect(z.breakdowns.payment_methods).toEqual({ external: till });
  expect(z.breakdowns.refund_count).toBe(1);
});

it('combines keys for one stored page method and keeps the remaining tender and own payment', () => {
  const methodId = 'x'.repeat(64);
  const card = { ...pageCard, methodId };
  const row = refund({ stripe: 100, external: 200, other: 50 }, 'remote', 75,
    { stripe: card, external: { ...card, methodId: methodId + 'extra' } });
  const split = splitPageRefunds([row], []);
  expect(split.pageRefundRows).toEqual([{ refund_id: row.id, session_id: sessionId, late: false,
    method_id: `external:${methodId}`, name, amountMinor: 300 }]);
  expect(split.refunds[0].result?.byMethod).toEqual({ other: 50 });
  expect(split.refunds[0].result?.ownPaymentMinor).toBe(75);
});

it('uses the method id for an empty stored page method name', () => {
  const row = refund({ stripe: 300 }, 'remote', 0, { stripe: { ...pageCard, name: '' } });
  expect(splitPageRefunds([row], []).pageRefundRows).toMatchObject([{ method_id: 'external:stripe', name: 'stripe', amountMinor: 300 }]);
});

it('returns the same refund for malformed stored page methods and entries', () => {
  for (const stored of [
    null, 'stripe', Object.assign([], pageMethods), Object.assign(new Date(), pageMethods), Object.create(pageMethods),
    { stripe: null }, { stripe: Object.assign([], pageCard) }, { stripe: Object.assign(new Date(), pageCard) },
    { stripe: { ...pageCard, methodId: 1 } }, { stripe: { ...pageCard, methodId: '' } },
    { stripe: { ...pageCard, name: 1 } },
    { stripe: { ...pageCard, cash: 'false' } }, { stripe: { methodId: 'stripe', name } },
  ]) {
    const row = refund({ stripe: 300 });
    row.result!.pageMethods = stored;
    const split = splitPageRefunds([row], []);
    expect(split.refunds[0]).toBe(row);
    expect(split.pageRefundRows).toEqual([]);
  }
});
