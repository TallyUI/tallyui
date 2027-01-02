import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orderDraftSchema } from '../order';
import { markOtherSession } from '../pos-order/other-session';
import { addPaymentOutcome } from '../pos-order/capture-state';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { posRefundCreator, type PosRefund } from '../refund/pos-refund';
import { useSale } from '../sale/use-sale';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { registerCommandCollection } from './register-commands';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { openSession } from './session-store';
import { useRegisterSession } from './use-register-session';
import { visitingOrders } from './visiting-orders';

// #3664: a sale of 4.00, 1.00 taken in session S1 of register 1 and 3.00 later, where the sale is finished. Both floats are 100.00.
// Money taken and its cash rounding follow the payment's session; number of sales, tax and discounts follow the sale's.
const storeKey = 'store', float = 10000, at = '2026-12-24T10:00:00.000Z';
const settings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const capabilities = { orderCreate: 17, register: 7, multiplePayments: true } as const;
type Method = 'cash' | 'external';
type Finish = 'with no session' | 'in S2';
const finishes: Finish[] = ['with no session', 'in S2'];

let db: RxDatabase, s1: string, s2: string;
const open = async (registerId: string) => (await openSession(db.sessions, { registerId, storeKey, expectedFloatMinor: float,
  countedFloatMinor: float, openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 } })).id;
beforeEach(async () => {
  db = await createRxDatabase({ name: 'payses' + Math.random().toString(36).slice(2),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ sessions: registerSessionCreator(), movements: { schema: cashMovementSchema }, closures: { schema: closureSchema },
    commands: registerCommandCollection(), drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), pos_refunds: posRefundCreator() });
  await ensureRegister(db.sessions, 'web');
  s1 = await open('register-1');
  s2 = await open('register-2');
});
afterEach(async () => { cleanup(); await db.remove(); });

function till(registerId: string, id?: string) {
  return renderHook(() => useSale(settings, { registerId, cashierRef: 'cashier', capabilities, drafts: db.drafts, orders: db.pos_orders,
    ...(id !== undefined ? { session: { id, sessions: db.sessions } } : {}),
    onSaleCompleted: async (sold) => { await db.pos_orders.insert(sold); } }),
  { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
}
type Till = ReturnType<typeof till>;
const pay = ({ result }: Till, method: Method, amountMinor: number) => act(() => {
  expect(result.current.addTender({ method, amountMinor })).toEqual(expect.any(String));
});
/** 1.00 is taken in S1 and the sale is parked; its id. */
async function start(method: Method = 'cash') {
  const sale = till('register-1', s1);
  act(() => { expect(sale.result.current.addCustomLine({ name: 'Item', priceMinor: 400 })).toHaveProperty('id'); });
  pay(sale, method, 100);
  const { id } = sale.result.current.order;
  await act(async () => { expect(await sale.result.current.park()).toBeNull(); });
  sale.unmount();
  return id;
}
/** The parked sale is opened where it is finished, and 3.00 cash is taken there; the stored sale. */
async function finish(id: string, where: Finish | 'in S1', receiptShown = false) {
  const sale = where === 'in S2' ? till('register-2', s2) : till('register-1', where === 'in S1' ? s1 : undefined);
  await act(async () => { expect(await sale.result.current.resume(id)).toBeNull(); });
  pay(sale, 'cash', 300);
  await act(async () => { await sale.result.current.complete(); });
  expect(sale.result.current.stage.kind, sale.result.current.error ?? '').toBe('receipt');
  if (!receiptShown) {
    act(() => { sale.result.current.newSale(); });
    await waitFor(async () => expect(await db.drafts.find().exec()).toEqual([]));
    sale.unmount();
  }
  return (await db.pos_orders.findOne().exec()).toMutableJSON() as PosOrder;
}
const sell = async (where: Finish | 'in S1', method: Method = 'cash') => finish(await start(method), where);
const change = async (id: string, edit: (order: PosOrder) => void) => {
  await (await db.pos_orders.findOne(id).exec(true)).incrementalModify((order: PosOrder) => { edit(order); return order; });
};
async function register(session: string) {
  const registerId = (await db.sessions.findOne(session).exec(true)).register_id;
  const hook = renderHook(() => useRegisterSession({
    sessions: db.sessions, movements: db.movements, closures: db.closures, orders: db.pos_orders, commands: db.commands, refunds: db.pos_refunds,
    register: db.sessions, drafts: db.drafts, liveSale: null, currency: 'EUR', capabilities,
    storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' }, timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false,
  }));
  await waitFor(() => expect(hook.result.current.session?.id).toBe(session));
  await waitFor(() => expect(hook.result.current.expected).toBeTruthy());
  return hook;
}
const panel = async (session: string) => {
  const { result, unmount } = await register(session), { expected } = result.current;
  unmount();
  return expected;
};
/** What the live panel draws: takings by method as [sold, refunded], "Session sales" and its number of sales. */
const drawn = async (session: string) => {
  const { result, unmount } = await register(session), { paymentMethods, terms, salesCount } = result.current;
  unmount();
  return { sales: terms?.sessionSalesMinor, count: salesCount,
    takings: Object.fromEntries(Object.entries(paymentMethods).map(([method, row]) => [method, [row.sales_minor, row.refunds_minor]])) };
};
/** Counts what the panel expects and closes. */
async function report(session: string) {
  const { result, unmount } = await register(session);
  const counted = { ...result.current.expected } as Record<string, number>;
  await act(async () => { await result.current.actions.closeSession({ counted }); });
  unmount();
  return (await db.closures.findOne(session).exec(true)).toMutableJSON();
}
type Report = Awaited<ReturnType<typeof report>>;
const figures = ({ till_expected, period_sales_total_minor, breakdowns }: Report) => ({
  expected: till_expected, sales: period_sales_total_minor, count: breakdowns.transaction_count,
  takings: Object.fromEntries(Object.entries(breakdowns.payment_methods as Record<string, { sales_minor: number; refunds_minor: number }>)
    .map(([method, row]) => [method, [row.sales_minor, row.refunds_minor]])),
});
const first = { expected: { cash: 10100 }, sales: 100, count: 0, takings: { cash: [100, 0] } };
const rest = { expected: { cash: 10300 }, sales: 300, count: 1, takings: { cash: [300, 0] } };

describe('one sale, its payments in S1 and where it is finished', () => {
  it('PSX1 finished in S1: S1 has the whole sale', async () => {
    await sell('in S1');
    expect(figures(await report(s1))).toEqual({ expected: { cash: 10400 }, sales: 400, count: 1, takings: { cash: [400, 0] } });
  });
  it.each(finishes)('PSX2 finished %s: the panel of S1 expects its 1.00', async (where) => {
    await sell(where);
    expect(await panel(s1)).toEqual({ cash: 10100 });
  });
  it.each(finishes)('PSX3 finished %s: the report of S1 has the 1.00 and no sale', async (where) => {
    await sell(where);
    const closed = await report(s1);
    expect(figures(closed)).toEqual(first);
    expect(closed.variance).toEqual({ cash: 0 });
    expect(closed.order_ids).toEqual([]);
  });
  it.each(finishes)('PSX20 finished %s: the difference an approver is asked about in S1 reckons with its 1.00', async (where) => {
    await sell(where);
    const { result, unmount } = await register(s1);
    expect((await result.current.actions.closureApprovalInput({ cash: 10100 })).variance).toEqual({ cash: 0 });
    unmount();
  });
  it('PSX4 finished in S2: S2 has the 3.00 and the sale', async () => {
    await sell('in S2');
    expect(await panel(s2)).toEqual({ cash: 10300 });
    expect(figures(await report(s2))).toEqual(rest);
  });
  it('PSX5 finished after S1 closed: the report of S1 stays as it was stored, and S2 has its own 3.00', async () => {
    const id = await start(), before = await report(s1);
    expect(figures(before)).toEqual(first);
    await finish(id, 'in S2');
    expect((await db.closures.findOne(s1).exec(true)).toMutableJSON()).toEqual(before);
    expect(figures(await report(s2))).toEqual(rest);
  });
  it.each(finishes)('PSX6 1.00 by card, finished %s: the card takings of S1 have it', async (where) => {
    await sell(where, 'external');
    expect(figures(await report(s1))).toEqual({ expected: { cash: float, external: 100 }, sales: 100, count: 0, takings: { external: [100, 0] } });
  });
  it.each(finishes)('PSX7 finished %s, with the receipt still shown: the 1.00 counts once', async (where) => {
    await finish(await start(), where, true);
    expect(await panel(s1)).toEqual({ cash: 10100 });
    expect(figures(await report(s1))).toEqual(first);
  });
});

describe('the invariant: the sales totals of all sessions are the money taken in them, once', () => {
  const total = async () => (await report(s1)).period_sales_total_minor + (await report(s2)).period_sales_total_minor;
  it.each([
    ['2 finished with no session', 100, () => sell('with no session')], ['3 finished in S2', 400, () => sell('in S2')],
    ['5 by card, with no session', 100, () => sell('with no session', 'external')], ['5 by card, in S2', 400, () => sell('in S2', 'external')],
  ] as const)('PSX8 row %s: %i', async (_, sum, run) => {
    await run();
    expect(await total()).toBe(sum);
  });
  it('PSX9 row 4, S1 closed first: 400', async () => {
    const id = await start(), before = (await report(s1)).period_sales_total_minor;
    await finish(id, 'in S2');
    expect(before + (await report(s2)).period_sales_total_minor).toBe(400);
  });
  it('PSX10 row 7, the 1.00 given back in S1: 400 sold, 100 refunded, the drawer back at its float', async () => {
    const { id } = await sell('in S2');
    await change(id, (order) => { order.syncStatus = 'applied'; order.serverRefs = { orderId: 'store-sale', totalMinor: 400 }; });
    await db.pos_refunds.insert(refund('store-sale'));
    expect(await panel(s1)).toEqual({ cash: float });
    const [one, two] = [await report(s1), await report(s2)];
    expect(figures(one)).toEqual({ expected: { cash: float }, sales: 100, count: 0, takings: { cash: [100, 100] } });
    expect(one.period_refunds_total_minor).toBe(100);
    expect(one.period_sales_total_minor + two.period_sales_total_minor).toBe(400);
  });
});
function refund(orderId: string): PosRefund {
  const commandId = '019d0e2e-0000-7000-8000-000000000001', id = 'refund', registerId = 'register-1';
  return {
    id, commandId, orderId, sessionId: s1, registerId, status: 'applied', createdAt: at, updatedAt: at,
    envelope: { id: commandId, type: 'order.refund', version: 1, createdAt: at, deviceId: 'till', attempt: 1,
      payload: { clientRefundId: id, orderId, sessionId: s1, registerId, createdAt: at, lines: [], shippingMinor: 100, adjustmentMinor: 0,
        totalMinor: 100, destination: 'original_method', reason: 'Return' } },
    result: { byMethod: { cash: 100 }, totalMinor: 100, refunds: [] },
  };
}

describe('sales the store refused, and payments that do not count', () => {
  const refused = (order: PosOrder) => { order.syncStatus = 'rejected'; order.error = { code: 'unknown_variant', message: 'Refused' }; };
  it.each(finishes)('PSX11 finished %s and refused: the 1.00 is in S1 and in its held payments', async (where) => {
    const sale = await sell(where);
    await change(sale.id, refused);
    const closed = await report(s1);
    expect(figures(closed)).toEqual(first);
    expect(JSON.stringify(closed.breakdowns.held_payments)).toContain(sale.payments[0].id);
    expect(JSON.stringify(closed.breakdowns.held_payments)).not.toContain(sale.payments[1].id);
  });
  it.each(finishes)('PSX12 finished %s and rejected by an admin: nothing of it in S1', async (where) => {
    await change((await sell(where)).id, (order) => {
      order.syncStatus = 'rejected';
      order.error = { code: 'platform_error', message: 'Rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } };
    });
    expect(figures(await report(s1))).toEqual({ expected: { cash: float }, sales: 0, count: 0, takings: {} });
  });
  it.each(finishes)('PSX13 finished %s, the 1.00 sent without a session: S1 does not count it', async (where) => {
    await change((await sell(where)).id, (order) => { order.payments[0].sentWithoutSession = true; });
    expect(figures(await report(s1))).toEqual({ expected: { cash: float }, sales: 0, count: 0, takings: {} });
  });
  it.each(finishes)('PSX23 finished %s, a sale whose only payment of S1 was sent without a session does not visit S1', async (where) => {
    const sale = await sell(where);
    expect(visitingOrders(s1, [sale]).map(({ id }) => id)).toEqual([sale.id]);
    const [first, ...rest] = sale.payments;
    expect(visitingOrders(s1, [{ ...sale, payments: [{ ...first!, sentWithoutSession: true }, ...rest] }])).toEqual([]);
  });
  it('PSX14 a refused sale of S1, reopened and finished in S2: its 1.00 counts once', async () => {
    const sale = await sell('in S2');
    const { otherSessionTakenAt: _, ...old } = sale as PosOrder & { otherSessionTakenAt?: string };
    refused(old);
    await db.pos_orders.insert({ ...old, id: 'refused', saleId: 'refused', commandId: 'refused', sessionId: s1, reopenedAt: at,
      payments: [sale.payments[0]] });
    await change(sale.id, (order) => { order.saleId = 'refused'; });
    expect(await panel(s1)).toEqual({ cash: 10100 });
    const one = await report(s1), two = await report(s2);
    expect([one.till_expected, one.period_sales_total_minor]).toEqual([{ cash: 10100 }, 100]);
    expect([two.till_expected, two.period_sales_total_minor]).toEqual([{ cash: 10300 }, 300]);
  });
  it('PSX22 refused after S2 closed and finished again: S1 still has the 1.00 once, and no later report has any of it', async () => {
    const sale = await sell('in S2');
    await change(sale.id, refused);
    const two = await report(s2);
    const { sessionId: _, otherSessionTakenAt: __, ...again } = sale as PosOrder & { otherSessionTakenAt?: string };
    await change(sale.id, (order) => { order.reopenedAt = at; });
    await db.pos_orders.insert(markOtherSession({ ...again, id: 'again', saleId: sale.id, commandId: 'again', countedInClosureOf: s2 }));
    expect(await panel(s1)).toEqual({ cash: 10100 });
    const one = await report(s1), later = await report(await open('register-2'));
    expect([one, two, later].map(({ till_expected, period_sales_total_minor }) => [till_expected, period_sales_total_minor]))
      .toEqual([[{ cash: 10100 }, 100], [{ cash: 10300 }, 300], [{ cash: float }, 0]]);
  });
});

describe('the live panel, by method (#3680)', () => {
  it.each(finishes.flatMap((where) => (['cash', 'external'] as const).map((method) => [where, method] as const)))(
    'PSX24 finished %s, the 1.00 by %s: S1 draws it under its method and no sale', async (where, method) => {
      await sell(where, method);
      expect(await drawn(s1)).toEqual({ sales: 100, count: 0, takings: { [method]: [100, 0] } });
    });
  it.each(['cash', 'external'] as const)('PSX25 the 1.00 by %s: S2 draws its own 3.00 and the sale', async (method) => {
    await sell('in S2', method);
    expect(await drawn(s2)).toEqual({ sales: 300, count: 1, takings: { cash: [300, 0] } });
  });
  it.each(['cash', 'external'] as const)('PSX26 a page payment by %s on the refused sale of S1, finished again in S2: its 1.00 counts once, in S1', async (method) => {
    const sale = await sell('in S2', method);
    const { otherSessionTakenAt: _, ...old } = sale as PosOrder & { otherSessionTakenAt?: string };
    // The page's payment names no session: it counts in its order's. The copy that is finished again names S1.
    const { sessionId: __, ...page } = sale.payments[0];
    await db.pos_orders.insert({ ...old, id: 'refused', saleId: 'refused', commandId: 'refused', sessionId: s1, reopenedAt: at,
      syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'Refused' },
      payments: [{ ...page, id: 'attempt-0', orderPayAttemptId: 'attempt', orderPayRegisterId: 'register-1' }] });
    await change(sale.id, (order) => { order.saleId = 'refused'; });
    const live = await drawn(s1);
    expect([live.sales, live.takings]).toEqual([100, { [method]: [100, 0] }]);
    expect(await drawn(s2)).toMatchObject({ sales: 300, takings: { cash: [300, 0] } });
    const one = await report(s1), two = await report(s2);
    expect([one.period_sales_total_minor, figures(one).takings]).toEqual([100, { [method]: [100, 0] }]);
    expect([two.period_sales_total_minor, figures(two).takings]).toEqual([300, { cash: [300, 0] }]);
  });
  const none = { sales: 0, count: 0, takings: {} };
  it.each(['cash', 'external'] as const)('PSX27 the 1.00 by %s, the sale cancelled on the store: neither session has any of it', async (method) => {
    const { id } = await sell('in S2', method);
    await change(id, (order) => { order.storeSettlement = { kind: 'cancel', state: 'done', attemptId: 'cancel', at }; });
    expect(await drawn(s1)).toEqual(none);
    expect(await drawn(s2)).toEqual(none);
    expect(figures(await report(s1))).toEqual({ expected: { cash: float }, ...none });
  });
  it.each(['cash', 'external'] as const)('PSX28 the 1.00 by %s given back in a reverse that is still under way: S1 has nothing, S2 keeps its 3.00', async (method) => {
    const sale = await sell('in S2', method), [visiting, own] = sale.payments;
    await change(sale.id, (order) => { order.storeSettlement = { kind: 'reverse', state: 'sending', attemptId: 'reverse', at,
      legs: [{ paymentId: visiting.id, commandId: 'a', done: true }, { paymentId: own.id, commandId: 'b' }] }; });
    expect(await drawn(s1)).toEqual(none);
    expect(await drawn(s2)).toMatchObject({ sales: 300, takings: { cash: [300, 0] } });
    expect(figures(await report(s1))).toEqual({ expected: { cash: float }, ...none });
  });
});

describe('cash rounding', () => {
  it.each([['S1', 0, 2, undefined], ['S2', 1, undefined, 2]] as const)(
    'PSX15 a rounding on the payment of %s is in that report once', async (_, index, inFirst, inSecond) => {
      const { id } = await sell('in S2');
      await change(id, (order) => { order.cashRoundings = [{ paymentId: order.payments[index].id, minor: 2 }]; });
      expect((await report(s1)).breakdowns.cash_rounding_minor).toBe(inFirst);
      expect((await report(s2)).breakdowns.cash_rounding_minor).toBe(inSecond);
    });
  it('PSX16 S1 closed first: a rounding on its payment is not in the report of S2', async () => {
    const id = await start();
    await report(s1);
    const sale = await finish(id, 'in S2');
    await change(sale.id, (order) => { order.cashRoundings = [{ paymentId: order.payments[0].id, minor: 2 }]; });
    expect((await report(s2)).breakdowns).not.toHaveProperty('cash_rounding_minor');
  });
});

describe('a card payment of S1 whose capture is not known', () => {
  const warn = (code: 'payment_capture_uncertain' | 'payment_capture_failed') => (order: PosOrder) => {
    order.syncStatus = 'applied';
    order.serverRefs = { orderId: 'store-sale', totalMinor: 400 };
    const leg = { clientPaymentId: order.payments[0].id, paymentIntentId: 'pi' };
    order.warnings = [code === 'payment_capture_failed' ? { code, ...leg, holdReleased: false } : { code, ...leg }];
    order.captureChangedAt = at;
  };
  it.each(finishes)('PSX17 finished %s: S1 lists it to check and as left out, and counts nothing', async (where) => {
    const sale = await sell(where, 'external');
    await change(sale.id, warn('payment_capture_uncertain'));
    const closed = await report(s1);
    expect(figures(closed)).toEqual({ expected: { cash: float }, sales: 0, count: 0, takings: {} });
    expect(closed.breakdowns.cards_to_check).toMatchObject({ count: 1, amount_minor: 100 });
    expect(closed.breakdowns.left_out).toMatchObject({ payment_ids: [sale.payments[0].id] });
    expect((await report(s2)).breakdowns).not.toHaveProperty('cards_to_check');
  });
  it.each(finishes)('PSX18 finished %s, counted in S1, then failed: the next report of register 1 takes it off once', async (where) => {
    const sale = await sell(where, 'external'), before = await report(s1);
    expect(before.period_sales_total_minor).toBe(100);
    await change(sale.id, warn('payment_capture_failed'));
    const next = await report(await open('register-1'));
    expect(next.breakdowns.late_card_payments).toMatchObject({ lines: [{ payment_id: sale.payments[0].id, amount_minor: -100 }] });
    expect((await db.closures.findOne(s1).exec(true)).toMutableJSON()).toEqual(before);
    expect((await report(await open('register-1'))).breakdowns).not.toHaveProperty('late_card_payments');
    expect((await report(s2)).breakdowns).not.toHaveProperty('late_card_payments');
  });
  it.each(finishes)('PSX19 finished %s, left out of S1, then captured: the next report of register 1 adds it once', async (where) => {
    const sale = await sell(where, 'external');
    await change(sale.id, warn('payment_capture_uncertain'));
    await report(s1);
    await change(sale.id, (order) => {
      expect(addPaymentOutcome(order, { clientOrderId: order.id, clientPaymentId: order.payments[0].id, state: 'captured' }, at)).toBe(true);
    });
    const next = await report(await open('register-1'));
    expect(next.breakdowns.late_card_payments).toMatchObject({ lines: [{ payment_id: sale.payments[0].id, amount_minor: 100 }] });
    expect((await report(await open('register-1'))).breakdowns).not.toHaveProperty('late_card_payments');
  });
});
