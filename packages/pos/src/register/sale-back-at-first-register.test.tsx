import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ServerCapabilities } from '@tallyui/core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { orderDraftSchema } from '../order';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { useSale } from '../sale/use-sale';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { registerCommandCollection } from './register-commands';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { closeSession, openSession, writeClosure } from './session-store';
import { RegisterApprovalRequiredError, useRegisterSession } from './use-register-session';

// #3555, the money table: 10.00 taken in S2 (float 100.00), refused, completed in T on another register, refused, and back in S2.
// Each row uses the real completion, reopen and close.
const storeKey = 'store', float = 10000;
const settings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(settings));
const capabilities: ServerCapabilities = {
  orderCreate: 14, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: true, coupons: true,
  taxExempt: true, lineTax: { none: true, classes: true }, register: 5, registerTakeOver: false,
  customLineFacts: { virtual: true, downloadable: true }, orderPay: true, customerTaxIdsCopied: true,
};
type Till = { registerId: string; sessionId: string };

let db: RxDatabase, here: Till;
beforeEach(async () => {
  db = await createRxDatabase({ name: 'saleback' + Math.random().toString(36).slice(2),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ sessions: registerSessionCreator(), movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, commands: registerCommandCollection(), drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  await ensureRegister(db.sessions, 'web');
});
afterEach(async () => { cleanup(); await db.remove(); });

/** The next steps are on this till. */
function on(till: Till) { cleanup(); here = till; }
async function open(registerId: string): Promise<Till> {
  const { id } = await openSession(db.sessions, { registerId, storeKey, expectedFloatMinor: float, countedFloatMinor: float,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 30 } });
  on({ registerId, sessionId: id });
  return here;
}
function sale() {
  const { registerId, sessionId } = here;
  const { result } = renderHook(() => useSale(settings, { registerId, cashierRef: 'cashier', capabilities,
    drafts: db.drafts, orders: db.pos_orders, session: { id: sessionId, sessions: db.sessions },
    onSaleCompleted: async (sold) => { await db.pos_orders.insert(sold); } }),
  { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  return {
    line(priceMinor: number) { act(() => { expect(result.current.addCustomLine({ name: 'Item', priceMinor })).toHaveProperty('id'); }); },
    take(amountMinor: number, method: 'cash' | 'external' = 'cash') {
      act(() => { expect(result.current.addTender({ method, amountMinor })).toEqual(expect.any(String)); });
    },
    async resume(id: string) { await act(async () => { expect(await result.current.resume(id)).toBeNull(); }); },
    async finish(): Promise<PosOrder> {
      await act(async () => { await result.current.complete(); });
      expect(result.current.stage.kind, result.current.error ?? '').toBe('receipt');
      return (await db.pos_orders.findOne({ selector: { syncStatus: 'pending' } }).exec()).toMutableJSON();
    },
  };
}
async function sell(amountMinor: number, method: 'cash' | 'external' = 'cash') {
  const till = sale();
  till.line(amountMinor);
  till.take(amountMinor, method);
  return till.finish();
}
/** The parked sale completed on this till, with `extraMinor` more cash. */
async function complete(id: string, extraMinor = 0) {
  const till = sale();
  await till.resume(id);
  if (extraMinor) till.take(extraMinor);
  const saved = await till.finish();
  expect(saved).toMatchObject({ saleId: id, sessionId: here.sessionId });
  return saved;
}
/** The store refuses the order and finds the sale to be `totalMinor`; it is reopened and stays parked. */
async function refuse({ id, lines }: PosOrder, totalMinor = 1000) {
  cleanup(); // No cart holds the sale.
  await (await db.pos_orders.findOne(id).exec()).incrementalPatch({ syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'Refused' },
    lines: lines.map(({ custom: _custom, ...rest }) => ({ ...rest, productId: 'item', unitPriceMinor: totalMinor, netMinor: totalMinor })) });
  return reopenRefusedOrder(id, { orders: db.pos_orders, sessions: db.sessions, drafts: db.drafts, closures: db.closures, capabilities, taxContext });
}
/** 10.00 taken in S2 and refused there; T is open on the other register, and the next steps are on it. */
async function refusedInS2(method: 'cash' | 'external' = 'cash') {
  const s2 = await open('register'), id = await refuse(await sell(1000, method));
  return { s2, id, t: await open('second') };
}
/** `refusedInS2`, then completed and refused in T; back in S2 with the parked sale at `totalMinor`. */
async function backInS2(method: 'cash' | 'external' = 'cash', totalMinor = 1000) {
  const { s2, t, id } = await refusedInS2(method), back = await refuse(await complete(id), totalMinor);
  on(s2);
  return { s2, t, id: back };
}

async function register(varianceThreshold?: number) {
  const { registerId, sessionId } = here;
  const { result } = renderHook(() => useRegisterSession({
    sessions: db.sessions, movements: db.movements, closures: db.closures, orders: db.pos_orders, commands: db.commands,
    register: db.sessions, drafts: db.drafts, liveSale: null, currency: 'EUR', capabilities, varianceThreshold,
    storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' }, timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false,
  }));
  await waitFor(() => expect(result.current.session?.id).toBe(sessionId));
  return result;
}
type Figures = { expected: Record<string, number>; takings: Record<string, number>; sales: number; count: number };
/** Closes this till's session: the panel just before, and the report, both hold these figures. */
async function expectClose(till: Till, { expected, takings, sales, count }: Figures) {
  on(till);
  const result = await register(), methods = Object.fromEntries(Object.entries(takings)
    .map(([method, sales_minor]) => [method, { sales_minor, refunds_minor: 0 }]));
  const { expected: panel, terms, salesCount, paymentMethods } = result.current;
  expect.soft({ expected: panel, takings: paymentMethods, sales: terms!.sessionSalesMinor, count: salesCount }, 'panel')
    .toEqual({ expected, takings: methods, sales, count });
  await act(async () => { await result.current.actions.closeSession({ counted: { cash: float } }); });
  const row = (await db.closures.findOne(till.sessionId).exec()).toJSON();
  // The first report of its register, so the running total is this one's sales.
  expect.soft({ expected: row.till_expected, takings: row.breakdowns.payment_methods, sales: row.period_sales_total_minor,
    running: row.perpetual_sales_total_minor, count: row.breakdowns.transaction_count }, 'report')
    .toEqual({ expected, takings: methods, sales, running: sales, count });
}
const cash = (expected: number, sales: number, count = 1): Figures => ({ expected: { cash: expected }, takings: sales ? { cash: sales } : {}, sales, count });

it('RP1 completed in S2, T, S2: once in S2, and in T a sale with no money', async () => {
  const { s2, t, id } = await backInS2();
  await complete(id);
  await expectClose(s2, cash(11000, 1000));
  await expectClose(t, cash(10000, 0));
});

it('RP2 row 1, made 8.00 at the end with 2.00 paid back: S2 has 8.00', async () => {
  const { s2, id } = await backInS2('cash', 800);
  expect(await complete(id)).toMatchObject({ totalMinor: 800, payments: [{ amountMinor: 800, paidBackMinor: 200 }] });
  await expectClose(s2, cash(10800, 800));
});

it('RP3 row 1, made 12.00 at the end with 2.00 more cash: S2 has 12.00', async () => {
  const { s2, id } = await backInS2('cash', 1200);
  expect(await complete(id, 200)).toMatchObject({ totalMinor: 1200 });
  await expectClose(s2, cash(11200, 1200));
});

it('RP4 row 1 by card: S2 has the card payment once', async () => {
  const { s2, id } = await backInS2('external');
  await complete(id);
  await expectClose(s2, { expected: { cash: 10000, external: 1000 }, takings: { external: 1000 }, sales: 1000, count: 1 });
});

it('RP5 completed in S2, T, T, S2: once in S2, and once in T with no money', async () => {
  const { s2, t, id } = await refusedInS2(), back = await refuse(await complete(await refuse(await complete(id))));
  on(s2);
  await complete(back);
  await expectClose(s2, cash(11000, 1000));
  await expectClose(t, cash(10000, 0));
});

it('RP6 row 5 with 2.00 more cash taken in T: S2 has its 10.00 and T its 2.00', async () => {
  const { s2, t, id } = await refusedInS2(), back = await refuse(await complete(await refuse(await complete(id), 1200), 200), 1200);
  on(s2);
  expect(await complete(back)).toMatchObject({ totalMinor: 1200 });
  await expectClose(s2, cash(11000, 1000));
  await expectClose(t, cash(10200, 200));
});

it('RP7 completed in S2, T, S2, T: once in each, the money in S2', async () => {
  const { s2, t, id } = await backInS2(), again = await refuse(await complete(id));
  on(t);
  await complete(again);
  await expectClose(s2, cash(11000, 1000));
  await expectClose(t, cash(10000, 0));
});

it('RP8 T closes while the sale is parked, then it is completed in S2: once in S2', async () => {
  const { s2, t, id } = await backInS2();
  await expectClose(t, cash(10000, 0));
  on(s2);
  await complete(id);
  await expectClose(s2, cash(11000, 1000));
});

it('RP9 completed in S2 and T and no further: the 10.00 stays in S2, which took it', async () => {
  const { s2, t, id } = await refusedInS2();
  await complete(id);
  await expectClose(s2, cash(11000, 1000));
  await expectClose(t, cash(10000, 0));
});

it('RP10 refused in T as well and parked: the 10.00 stays in S2', async () => {
  const { s2 } = await backInS2();
  await expectClose(s2, cash(11000, 1000));
});

it('RP11 refused in S2 and parked: the 10.00 stays in S2', async () => {
  const s2 = await open('register');
  await refuse(await sell(1000));
  await expectClose(s2, cash(11000, 1000));
});

it('RP12 completed in S2, T, S2, refused there and parked: once in S2', async () => {
  const { s2, id } = await backInS2();
  await refuse(await complete(id));
  await expectClose(s2, cash(11000, 1000));
});

it('RP13 row 1 beside another sale of 5.00 in S2: each counts once', async () => {
  const { s2, id } = await backInS2();
  await complete(id);
  cleanup();
  await sell(500);
  await expectClose(s2, cash(11500, 1500, 2));
});

it('RP14 row 1: the close check asks a manager for a count of 120.00 and accepts 110.00, as the report expects', async () => {
  const { s2, id } = await backInS2();
  await complete(id);
  on(s2);
  const result = await register(0);
  await act(async () => {
    await expect(result.current.actions.closeSession({ counted: { cash: 12000 } })).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
  });
  await act(async () => { await result.current.actions.closeSession({ counted: { cash: 11000 } }); });
  expect((await db.closures.findOne(s2.sessionId).exec()).toJSON()).toMatchObject({ till_expected: { cash: 11000 }, variance: { cash: 0 } });
});

// The hook also hands over every order with such a payment, so only a direct call lacks the link in that list.
it('RP16 a payment without a session that only the replaced first order holds is not named, linked by `refusedOrders` alone', async () => {
  const { s2, id } = await backInS2(), last = await complete(id);
  const stored = async (key: string): Promise<PosOrder> => (await db.pos_orders.findOne(key).exec()).toMutableJSON();
  const middle = await stored(id), first = await stored(middle.saleId!);
  const { sessionId: _sessionId, ...payment } = first.payments[0];
  const outside = { ...payment, id: 'a0000000-0000-4000-8000-000000000001', noSessionRegisterId: s2.registerId };
  const session = await closeSession(db.sessions, s2.sessionId, { counted: { cash: 11000 } });
  const { till_expected, breakdowns } = await writeClosure({ closures: db.closures, register: db.sessions, storeKey, session, counted: 11000,
    otherTenders: {}, movements: [], currency: 'EUR', softwareVersion: '1.0.0',
    orders: [{ ...first, payments: [...first.payments, outside] }, last], refusedOrders: [middle] });
  expect({ till_expected, list: breakdowns.taken_outside_session }).toEqual({ till_expected: { cash: 11000 }, list: undefined });
});
