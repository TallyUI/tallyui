// #3443: a sale with a total of 0 takes no payment, whichever tender it is started with.
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { orderDraftSchema } from '../order';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { deriveExpected, paymentLedgerRows, takingsByMethod } from '../register/expected';
import { registerSessionCreator } from '../register/schemas';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { paymentMadeFrom } from './mounted-sales';
import { SALE_HAS_PAYMENT, useSale } from './index';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const at = '2026-12-28T10:00:00.000Z', registerId = 'register-1', sessionId = 's1';
type Hook = ReturnType<typeof renderSale>['result'];
let db: RxDatabase;
beforeEach(async () => {
  db = await createRxDatabase({ name: `free${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); paymentMadeFrom.clear(); await db.remove(); });

function renderSale({ session = false, settings = pricing } = {}) {
  return renderHook(() => useSale(settings, { registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 },
    session: session ? { id: sessionId, sessions: db.register_sessions } : undefined, drafts: db.pos_drafts, orders: db.pos_orders,
    onSaleCompleted: async (sold) => { await db.pos_orders.insert(sold); },
  }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
}
/** A cart with one item of this price. */
function cart(priceMinor: number, options?: Parameters<typeof renderSale>[0]) {
  const hook = renderSale(options);
  act(() => { hook.result.current.addCustomLine({ name: 'Item', priceMinor }); });
  return hook;
}
function discountAll(result: Hook) {
  act(() => { expect(result.current.applyDiscount(result.current.order.lineItems[0].id, { type: 'percentage', value: 100 })).toBeNull(); });
}
const start = (result: Hook, method: 'cash' | 'external') => act(() => result.current.startTender(method));
const legs = (result: Hook) => result.current.order.payments.map(({ method, amountMinor }) => [method, amountMinor]);
/** The sale is in tender at a total of 0 with no payment, and completes as an order without one. */
async function completesFree(result: Hook): Promise<PosOrder> {
  expect(result.current).toMatchObject({ error: null, stage: { kind: 'tender' }, order: { totalMinor: 0, payments: [] } });
  await act(() => result.current.complete());
  const { stage } = result.current;
  if (stage.kind !== 'receipt') throw new Error(result.current.error ?? 'missing receipt');
  expect(stage.order.payments).toEqual([]);
  const rows = await db.pos_orders.find().exec();
  expect(rows).toHaveLength(1);
  expect(rows[0].toJSON()).toMatchObject({ id: stage.posOrder.id, totalMinor: 0, payments: [] });
  return rows[0].toJSON() as PosOrder;
}

it.each([['Z1', 'cash'], ['Z2', 'external']] as const)('%s: an item with a price of 0, started with %s, completes with no payment', async (_, method) => {
  const { result } = cart(0);
  start(result, method);
  await completesFree(result);
});

it.each([false, true])('Z3: a 100%% line discount, started with external, completes with no payment, prices include tax %s', async (pricesIncludeTax) => {
  const { result } = cart(1000, { settings: { ...pricing, pricesIncludeTax, taxRatesPpm: { default: 250000 } } });
  expect(result.current.order.totalMinor).toBe(pricesIncludeTax ? 1000 : 1250);
  discountAll(result);
  start(result, 'external');
  await completesFree(result);
});

it('Z4: the drawer expects no external takings from a free sale started with external', async () => {
  const { result } = cart(0, { session: true });
  start(result, 'external');
  const stored = await completesFree(result);
  expect(stored.sessionId).toBe(sessionId);
  expect(deriveExpected({ session: { id: sessionId, countedFloatMinor: 0 }, movements: [], ledgerRowsBySession: paymentLedgerRows([stored]) })).toEqual({ cash: 0 });
  expect(Object.keys(takingsByMethod([stored], sessionId))).toEqual([]);
});

it.each([['Z5', 1], ['Z6', 4375]] as const)('%s: a total of %i, started with external, is filled in whole', async (_, totalMinor) => {
  const { result } = cart(totalMinor);
  start(result, 'external');
  expect(legs(result)).toEqual([['external', totalMinor]]);
  await act(() => result.current.complete());
  expect(result.current.stage.kind).toBe('receipt');
  expect((await db.pos_orders.findOne().exec()).toJSON()).toMatchObject({ totalMinor, payments: [{ method: 'external', amountMinor: totalMinor }] });
});

it('Z7: discounted to 0 after Back and started with external again, the first card payment is gone and none is added', async () => {
  const { result } = cart(1000);
  start(result, 'external');
  expect(legs(result)).toEqual([['external', 1000]]);
  // While the filled-in payment is there, the total cannot be discounted away under it.
  act(() => { expect(result.current.applyDiscount(result.current.order.lineItems[0].id, { type: 'percentage', value: 100 })).toBe(SALE_HAS_PAYMENT); });
  expect(legs(result)).toEqual([['external', 1000]]);
  act(() => result.current.cancelTender());
  discountAll(result);
  start(result, 'external');
  await completesFree(result);
});

it('Z9: an item added in checkout to a free sale started with external has to be paid', async () => {
  const { result } = cart(0);
  start(result, 'external');
  act(() => { expect(result.current.addCustomLine({ name: 'Priced', priceMinor: 700 })).toEqual({ id: expect.any(String) }); });
  expect(result.current).toMatchObject({ stage: { kind: 'tender' }, order: { totalMinor: 700, payments: [] } });
  await act(() => result.current.complete());
  expect(result.current.stage.kind).toBe('tender');
  expect(await db.pos_orders.find().exec()).toEqual([]);
  start(result, 'external');
  expect(legs(result)).toEqual([['external', 700]]);
  await act(() => result.current.complete());
  expect(result.current.stage.kind).toBe('receipt');
  expect((await db.pos_orders.findOne().exec()).toJSON()).toMatchObject({ totalMinor: 700, payments: [{ method: 'external', amountMinor: 700 }] });
});

it('Z10: a total below 0, started with external, is filled in as before', () => {
  const { result } = cart(-500);
  expect(result.current.order.totalMinor).toBe(-500);
  start(result, 'external');
  expect(legs(result)).toEqual([['external', -500]]);
});

it('Z12: a card payment the app filled in on a free sale is taken away when it starts with external', async () => {
  const { result } = cart(0);
  act(() => result.current.setTender({ method: 'external', amountMinor: 0 }));
  expect(legs(result)).toEqual([['external', 0]]);
  start(result, 'external');
  await completesFree(result);
});

it('Z8: cash held for the whole total, started with external, gets no card payment', () => {
  const { result } = cart(1000);
  start(result, 'cash');
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 1000 })).toEqual(expect.any(String)); });
  start(result, 'external');
  expect(legs(result)).toEqual([['cash', 1000]]);
});

it('Z11: a free sale reloaded in the tender stage asks about no card payment', async () => {
  const { result, unmount } = cart(0, { session: true });
  start(result, 'external');
  const { id } = result.current.order;
  act(() => result.current.setNote('in tender'));
  await waitFor(async () => expect(JSON.parse((await db.pos_drafts.findOne(id).exec())?.data ?? 'null'))
    .toMatchObject({ note: 'in tender', payments: [], live: { sessionId } }));
  unmount();
  paymentMadeFrom.clear();
  const next = renderSale({ session: true }).result;
  await waitFor(() => expect(next.current.order.id).toBe(id));
  expect(next.current).toMatchObject({ enteredPayment: null, error: null, order: { totalMinor: 0, payments: [], lineItems: [{ name: 'Item' }] } });
});
