import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ServerCapabilities } from '@tallyui/core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { orderDraftSchema } from '../order';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { useSale } from '../sale/use-sale';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { registerCommandCollection } from './register-commands';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { openSession } from './session-store';
import { useRegisterSession } from './use-register-session';

// #3664: a sale of 4.00. 1.00 cash is taken in the open session S, whose float is 100.00. The app's sessions are then switched off and
// the sale is finished with 3.00 cash. The drawer money of S follows the payment's session (1.00), its sales figures the sale's (none).
const registerId = 'register', storeKey = 'store', float = 10000;
const settings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
// What WooCommerce gives for plugin 2.0.12: it does not declare `paymentWithoutSession`.
const undeclared: ServerCapabilities = {
  orderCreate: 14, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: true, coupons: true,
  taxExempt: true, lineTax: { none: true, classes: true }, register: 5, registerTakeOver: false,
  customLineFacts: { virtual: true, downloadable: true }, orderPay: true, customerTaxIdsCopied: true,
};
const stores = [['a store that does not declare payments without a session', undeclared],
  ['a store that declares them', { ...undeclared, paymentWithoutSession: 1 } as ServerCapabilities]] as const;

let db: RxDatabase, sessionId: string;
beforeEach(async () => {
  db = await createRxDatabase({ name: 'afterfinish' + Math.random().toString(36).slice(2),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ sessions: registerSessionCreator(), movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, commands: registerCommandCollection(), drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  await ensureRegister(db.sessions, 'web');
  sessionId = (await openSession(db.sessions, { registerId, storeKey, expectedFloatMinor: float, countedFloatMinor: float,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 } })).id;
});
afterEach(async () => { cleanup(); await db.remove(); });

function till(capabilities: ServerCapabilities) {
  const { result, rerender } = renderHook((id: string | undefined) => useSale(settings, { registerId, cashierRef: 'cashier', capabilities,
    drafts: db.drafts, orders: db.pos_orders, ...(id !== undefined ? { session: { id, sessions: db.sessions } } : {}),
    onSaleCompleted: async (sold) => { await db.pos_orders.insert(sold); } }),
  { initialProps: sessionId as string | undefined,
    wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  return { result, know: (id: string | undefined) => rerender(id) };
}
type Till = ReturnType<typeof till>;
const cash = ({ result }: Till, amountMinor: number) => act(() => {
  expect(result.current.addTender({ method: 'cash', amountMinor })).toEqual(expect.any(String));
});
/** 1.00 in S and 3.00 after `between`; the stored sale. */
async function sell(capabilities: ServerCapabilities, between: (sale: Till) => void | Promise<void>): Promise<PosOrder> {
  const sale = till(capabilities), { result } = sale;
  act(() => { expect(result.current.addCustomLine({ name: 'Item', priceMinor: 400 })).toHaveProperty('id'); });
  cash(sale, 100);
  await between(sale);
  cash(sale, 300);
  await act(async () => { await result.current.complete(); });
  expect(result.current.stage.kind, result.current.error ?? '').toBe('receipt');
  const sold = (await db.pos_orders.findOne().exec()).toMutableJSON();
  // The finished sale's own copy stays on the till while the receipt is shown, and counts until the next sale starts.
  act(() => { result.current.newSale(); });
  await waitFor(async () => expect(await db.drafts.find().exec()).toEqual([]));
  return sold;
}
const switchedOff = (sale: Till) => sale.know(undefined);
async function parkedAndSwitchedOff(sale: Till) {
  const { id } = sale.result.current.order;
  await act(async () => { expect(await sale.result.current.park()).toBeNull(); });
  sale.know(undefined);
  await act(async () => { expect(await sale.result.current.resume(id)).toBeNull(); });
}
async function register(capabilities: ServerCapabilities) {
  const { result } = renderHook(() => useRegisterSession({
    sessions: db.sessions, movements: db.movements, closures: db.closures, orders: db.pos_orders, commands: db.commands,
    register: db.sessions, drafts: db.drafts, liveSale: null, currency: 'EUR', capabilities,
    storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' }, timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false,
  }));
  await waitFor(() => expect(result.current.session?.id).toBe(sessionId));
  await waitFor(() => expect(result.current.expected).toBeTruthy());
  return result;
}
async function report(capabilities: ServerCapabilities, counted: number) {
  const result = await register(capabilities);
  await act(async () => { await result.current.actions.closeSession({ counted: { cash: counted } }); });
  const { till_expected, variance, period_sales_total_minor, breakdowns } = (await db.closures.findOne(sessionId).exec()).toJSON();
  return { expected: till_expected, variance, sales: period_sales_total_minor, count: breakdowns.transaction_count, takings: breakdowns.payment_methods };
}

it.each(stores)('PSF1 control, finished in the session at %s: the panel and the report hold the whole 4.00', async (_, capabilities) => {
  expect((await sell(capabilities, () => undefined)).sessionId).toBe(sessionId);
  expect((await register(capabilities)).current.expected).toEqual({ cash: 10400 });
  expect(await report(capabilities, 10400)).toEqual({ expected: { cash: 10400 }, variance: { cash: 0 }, sales: 400, count: 1,
    takings: { cash: { sales_minor: 400, refunds_minor: 0 } } });
});

for (const [how, between] of [['switched off while the sale is on the till', switchedOff], ['parked, switched off, resumed', parkedAndSwitchedOff]] as const) {
  it.each(stores)(`PSF2 ${how}, at %s: the sale has no session, its first payment keeps the session`, async (_, capabilities) => {
    const saved = await sell(capabilities, between);
    expect(saved.sessionId).toBeUndefined();
    expect(saved.payments.map((payment) => [payment.amountMinor, payment.sessionId])).toEqual([[100, sessionId], [300, undefined]]);
  });
  it.each(stores)(`PSF3 ${how}, at %s: the panel expects the 1.00 of the session`, async (_, capabilities) => {
    await sell(capabilities, between);
    expect((await register(capabilities)).current.expected).toEqual({ cash: 10100 });
  });
  it.each(stores)(`PSF4 ${how}, at %s: the closing report expects the 1.00 and has no sale`, async (_, capabilities) => {
    await sell(capabilities, between);
    expect(await report(capabilities, 10100)).toEqual({ expected: { cash: 10100 }, variance: { cash: 0 }, sales: 100, count: 0,
      takings: { cash: { sales_minor: 100, refunds_minor: 0 } } });
  });
}

it.each(stores)('PSF5 control, at %s: with the sale still parked the report counts the 1.00 in cash, takings and sales total, and no sale', async (_, capabilities) => {
  const sale = till(capabilities);
  act(() => { expect(sale.result.current.addCustomLine({ name: 'Item', priceMinor: 400 })).toHaveProperty('id'); });
  cash(sale, 100);
  await act(async () => { expect(await sale.result.current.park()).toBeNull(); });
  expect(await report(capabilities, 10100)).toEqual({ expected: { cash: 10100 }, variance: { cash: 0 }, sales: 100, count: 0,
    takings: { cash: { refunds_minor: 0, sales_minor: 100 } } });
});
