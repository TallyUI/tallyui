import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import {
  addPosOrderCollection, addRegisterSessionCollection, cashMovementSchema, cashReturnId, closeSession, closureSchema, createOrderBuilder, createTaxContext,
  EARLIER_CASH_CLOSING, EARLIER_CASH_NOT_SET_UP, EARLIER_CASH_SALE_FINISHED, ensureRegister, finalizeOrder, openSession, orderDraftSchema, TaxProvider, taxProviderProps, useRegisterSession,
  useSale, uuidv7, writeClosure, writeOrderDraft, type EarlierCash, type Payment, type PosOrder,
} from '@tallyui/pos';
import { CancelPaymentView } from '../sale/cancel-payment-view';
import { Tender } from '../sale/tender';
import { useVoidInFlight } from '../sale/void-in-flight';
import { click } from './sale-harness';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const registerId = 'register', storeKey = 'store';
const note = "This cash was taken in another session. If that session's close counted it, giving it back is recorded as paid out in this one.";
const question = (amount: number) => `Return ${formatMoney({ amount, currency: 'EUR' })} cash to the customer`;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const text = (id: string) => screen.getByTestId(id).textContent;
const confirm = 'tender-cancel-confirm';
let db: RxDatabase, sale: ReturnType<typeof useSale>, a: string, b: string;
const open = async () => (await openSession(db.register_sessions, {
  registerId, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 16 },
})).id;
const movements = () => db.cash_movements.find().exec();
beforeEach(async () => {
  db = await createRxDatabase({ name: 'earlierui' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema }, pos_drafts: { schema: orderDraftSchema } });
  await addPosOrderCollection(db);
  await addRegisterSessionCollection(db);
  await ensureRegister(db.register_sessions, 'web');
  a = await open();
  await closeSession(db.register_sessions, a, { counted: { cash: 10000 } });
  b = await open();
});
afterEach(async () => { cleanup(); await db.remove(); });

type Options = {
  orders?: boolean; finished?: boolean; offline?: boolean;
  net?: boolean; counted?: boolean;
  amounts?: number[]; current?: number; unconfigured?: boolean; refused?: boolean; both?: boolean; confirmVoid?: boolean;
  beforeVoid?: (leg: Payment) => boolean | Promise<boolean>; afterVoid?: (leg: Payment, voided: boolean) => void; wait?: Promise<void>;
};
async function start(options: Options = {}) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(pricing)),
    storeOrder: options.refused ? { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' } : undefined });
  builder.addLine({ productId: 'coffee', name: 'Coffee', ...(options.refused && { storeLineId: '7' }), unitPrice: { amount: 400, currency: 'EUR' } });
  if (options.refused) builder.addPayment({ method: 'external', amountMinor: 400, storePaymentId: 'p1', locked: true });
  const ids = (options.amounts ?? [400]).map((amountMinor, index) => builder.addPayment({
    ...(options.net && { tenderedMinor: amountMinor, changeMinor: 0 }),
    id: uuidv7(), method: 'cash', amountMinor, status: 'captured', takenAt: '2026-12-17T10:00:00.000Z', sessionId: options.current === index ? b : a,
  }));
  const order = builder.getSnapshot();
  const stored = options.finished ? { ...finalizeOrder(order, { registerId, capabilities: { orderCreate: 12 } }), sessionId: a } : undefined;
  if (stored) await db.pos_orders.insert(stored);
  const session = await db.register_sessions.findOne(a).exec();
  await writeOrderDraft(db.pos_drafts, options.counted ? { ...order, afterClose: {
    sessionId: a, createdAt: session.closed_at_gmt, payments: order.payments, taxMinor: 0, fees: [], shipping: [],
  } } : order);
  await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey, session, counted: 10000, otherTenders: {},
    movements: [], orders: stored ? [stored] : [], drafts: await db.pos_drafts.find().exec(), softwareVersion: '1.0.0' });
  const register = renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
  }));
  const record = vi.fn<EarlierCash['returnEarlierCash']>(async input => {
    if (options.wait) await options.wait;
    return register.result.current.actions.returnEarlierCash(input);
  });
  const onRefused = vi.fn(), callbacks = { beforeVoid: options.beforeVoid, afterVoid: options.afterVoid };
  // A finished sale is asked about at resume, so its copy only opens when the stored orders load after that.
  let ordersLoaded = () => {};
  function Checkout() {
    const [loaded, setLoaded] = useState(!options.finished);
    ordersLoaded = () => setLoaded(true);
    sale = useSale(pricing, { registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 }, drafts: db.pos_drafts,
      autosave: false, session: { id: b, sessions: db.register_sessions },
      ...(options.orders && { orders: loaded ? db.pos_orders : undefined, onSaleCompleted: async (completed: PosOrder) => { await db.pos_orders.insert(completed); } }),
      earlierCash: options.unconfigured ? undefined : { ...register.result.current.actions, returnEarlierCash: record } });
    return <>
      {/* Offline, Back opens cancellation even on a fully paid sale. */}
      <Tender sale={sale} offline={options.offline ?? true} confirmVoid={options.confirmVoid} {...callbacks} />
      {options.both && sale.stage.kind === 'tender' ? <CancelPaymentView sale={sale} onClose={vi.fn()} onRefused={onRefused} {...callbacks} /> : null}
    </>;
  }
  render(<TaxProvider {...taxProviderProps(pricing)}><Checkout /><PortalHost /></TaxProvider>);
  expect(await act(() => sale.resume(order.id))).toBeNull();
  act(() => ordersLoaded());
  act(() => sale.startTender('cash'));
  return { ids, record, onRefused, stored, button: `tender-leg-${ids[0]}-void` };
}

it('H8 online Back clears the finished copy after Cancel is refused', async () => {
  const { button, stored } = await start({ orders: true, finished: true, offline: false });
  await act(async () => { press(button); });
  expect(screen.getByText(EARLIER_CASH_SALE_FINISHED)).toBeTruthy();
  await act(async () => { click('Back'); });
  expect(await db.pos_orders.find().exec()).toMatchObject([{ id: stored!.id }]);
  expect(sale.stage.kind).toBe('cart');
  expect(sale.order).toMatchObject({ lineItems: [], payments: [] });
});

it('H9 offline Back keeps the payment and allows parking after Cancel is refused', async () => {
  const { button, stored, ids: [id] } = await start({ orders: true, finished: true, offline: true });
  await act(async () => { press(button); });
  expect(screen.getByText(EARLIER_CASH_SALE_FINISHED)).toBeTruthy();
  click('Back');
  expect(sale.stage.kind).toBe('cart');
  expect(sale.order.payments).toMatchObject([{ id, status: 'captured' }]);
  expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
  expect(await act(() => sale.park())).toBeNull();
  expect(await db.pos_orders.find().exec()).toMatchObject([{ id: stored!.id }]);
});

it('H10 online Back completes an ordinary sale paid in full with earlier cash', async () => {
  const { ids: [id] } = await start({ orders: true, offline: false });
  const saleId = sale.order.id;
  await act(async () => { click('Back'); });
  expect(sale.stage.kind).toBe('receipt');
  expect(await db.pos_orders.find().exec()).toMatchObject([{ saleId, payments: [{ id }] }]);
});

it('C2 both questions name 400 for gross cash of 500 and the ledger pays out 400', async () => {
  const { ids, button } = await start({ amounts: [500], both: true, confirmVoid: true });
  expect(text(`tender-cancel-leg-${ids[0]}`)).toBe(question(400));
  await act(async () => { press(button); });
  expect(text('tender-leg-void-dialog')).toContain(question(400));
  await act(async () => { press('tender-leg-void-dialog-confirm'); });
  await waitFor(() => expect(sale.order.payments[0].status).toBe('voided'));
  expect(await movements()).toMatchObject([{ session_id: b, type: 'paid_out', amountMinor: 400 }]);
});

it('C4 gross cash is cancelled latest first for the two amounts named', async () => {
  const { ids: [first, last], record } = await start({ amounts: [250, 300] });
  click('Back');
  expect(text(`tender-cancel-leg-${first}`)).toBe(question(250));
  expect(text(`tender-cancel-leg-${last}`)).toBe(question(150));
  press(confirm);
  await waitFor(() => expect(sale.stage.kind).toBe('cart'));
  expect(record.mock.calls.map(([input]) => input.paymentId)).toEqual([last, first]);
  expect(await movements()).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: cashReturnId(last, 0), amountMinor: 150 }), expect.objectContaining({ id: cashReturnId(first, 0), amountMinor: 250 }),
  ]));
  expect(await movements()).toHaveLength(2);
  expect(sale.order.payments.map(p => p.status)).toEqual(['voided', 'voided']);
});

it('C5 earlier cash and this session’s cash both void, only earlier cash is paid out', async () => {
  const { ids } = await start({ amounts: [250, 150], current: 1 });
  click('Back');
  press(confirm);
  await waitFor(() => expect(sale.stage.kind).toBe('cart'));
  expect(sale.order.payments.map(p => p.status)).toEqual(['voided', 'voided']);
  expect(await movements()).toMatchObject([{ id: cashReturnId(ids[0], 0), amountMinor: 250 }]);
});

it('C2 a gross payment entirely given as change voids without a movement', async () => {
  const { record } = await start({ amounts: [400, 100], current: 0 });
  click('Back');
  press(confirm);
  await waitFor(() => expect(sale.stage.kind).toBe('cart'));
  expect(sale.order.payments.map(p => p.status)).toEqual(['voided', 'voided']);
  expect(record).not.toHaveBeenCalled();
  expect(await movements()).toEqual([]);
});

it.each(['ledger', 'view'])('E1 %s honours beforeVoid false', async surface => {
  const beforeVoid = vi.fn(() => false), afterVoid = vi.fn();
  const { button, record } = await start({ beforeVoid, afterVoid });
  if (surface === 'view') click('Back');
  await act(async () => { press(surface === 'view' ? confirm : button); });
  expect(beforeVoid).toHaveBeenCalledWith(sale.order.payments[0]);
  expect(afterVoid).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
  expect(await movements()).toEqual([]);
  expect(sale.order.payments[0].status).toBe('captured');
});

it.each(['ledger', 'view'])('E2 %s reports a failed record and leaves the pane showing the sentence', async surface => {
  const beforeVoid = vi.fn(() => true), afterVoid = vi.fn();
  const { button, record } = await start({ beforeVoid, afterVoid });
  record.mockResolvedValueOnce('closing');
  if (surface === 'view') click('Back');
  await act(async () => { press(surface === 'view' ? confirm : button); });
  expect(beforeVoid).toHaveBeenCalledOnce();
  expect(beforeVoid.mock.invocationCallOrder[0]).toBeLessThan(record.mock.invocationCallOrder[0]);
  expect(afterVoid).toHaveBeenCalledWith(sale.order.payments[0], false);
  expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
  expect(screen.getByText(EARLIER_CASH_CLOSING)).toBeTruthy();
  expect(sale.order.payments[0].status).toBe('captured');
});

it.each([true, false])('E3 the ledger holds the claim until the register answers, beforeVoid %s', async guarded => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const beforeVoid = vi.fn(() => true), afterVoid = vi.fn();
  const { button, record, onRefused } = await start({ wait, both: true, ...(guarded && { beforeVoid, afterVoid }) });
  const claim = renderHook(() => useVoidInFlight(sale.order.id));
  const leg = sale.order.payments[0];
  await act(async () => { press(button); });
  expect(record).toHaveBeenCalledOnce();
  expect(screen.getByTestId(button).getAttribute('aria-disabled')).toBe('true');
  expect(claim.result.current).toBe(true);
  expect(sale.order.payments[0].status).toBe('captured');
  press(confirm);
  expect(onRefused).toHaveBeenCalledOnce();
  expect(afterVoid).not.toHaveBeenCalled();
  await act(async () => { release(); });
  await waitFor(() => expect(sale.order.payments[0].status).toBe('voided'));
  expect(claim.result.current).toBe(false);
  if (guarded) {
    expect(beforeVoid).toHaveBeenCalledOnce();
    expect(afterVoid).toHaveBeenCalledWith(leg, true);
  }
  expect(await movements()).toMatchObject([{ session_id: b, amountMinor: 400 }]);
});

it.each([false, true])('E4 both notes are only for configured earlier cash, unconfigured %s', async unconfigured => {
  const { ids, button } = await start({ amounts: [200, 200], current: 1, both: true, unconfigured });
  for (const prefix of ['tender-leg', 'tender-cancel-leg']) {
    expect(screen.queryByTestId(`${prefix}-${ids[0]}-earlier-cash`)?.textContent).toBe(unconfigured ? undefined : note);
    expect(screen.queryByTestId(`${prefix}-${ids[1]}-earlier-cash`)).toBeNull();
  }
  if (unconfigured) {
    await act(async () => { press(button); });
    expect(screen.getByText(EARLIER_CASH_NOT_SET_UP)).toBeTruthy();
  }
});

it('N1 neither view offers to pay out a payment counted after close', async () => {
  const { ids: [id] } = await start({ counted: true, both: true });
  expect(sale.voidRefusal(id)).toBe('after_close');
  expect(screen.getByTestId('tender-ledger')).toBeTruthy();
  expect(screen.getByTestId('tender-cancel-view')).toBeTruthy();
  expect(screen.queryByTestId(`tender-leg-${id}-earlier-cash`)).toBeNull();
  expect(screen.queryByTestId(`tender-cancel-leg-${id}-earlier-cash`)).toBeNull();
});

it('T4 the store-refused button retries a failed record', async () => {
  const { ids: [id], record } = await start({ refused: true, net: true });
  const button = `tender-leg-${id}-refused-void`;
  record.mockResolvedValueOnce('closing');
  await act(async () => { press(button); });
  expect(sale.error).toBe(EARLIER_CASH_CLOSING);
  expect(sale.order.payments.find(p => p.id === id)?.status).toBe('captured');
  await act(async () => { press(button); });
  expect(sale.order.payments.find(p => p.id === id)?.status).toBe('voided');
  expect(await movements()).toMatchObject([{ id: cashReturnId(id, 0), amountMinor: 400 }]);
});

it('T5 two presses on the store-refused button share one pending beforeVoid', async () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const beforeVoid = vi.fn(async () => { await wait; return true; });
  const { ids: [id], record } = await start({ refused: true, net: true, beforeVoid, afterVoid: vi.fn() });
  const button = `tender-leg-${id}-refused-void`;
  act(() => { press(button); press(button); });
  expect(beforeVoid).toHaveBeenCalledOnce();
  expect(record).not.toHaveBeenCalled();
  await act(async () => { release(); });
  expect(sale.order.payments.find(p => p.id === id)?.status).toBe('voided');
});

it('E5 the store-refused button goes through voidEarlierCash', async () => {
  const { ids: [id] } = await start({ refused: true });
  const cancel = vi.spyOn(sale, 'voidEarlierCash');
  await act(async () => { press(`tender-leg-${id}-refused-void`); });
  expect(cancel).toHaveBeenCalledWith(id);
  expect(sale.order.payments.find(p => p.id === id)?.status).toBe('voided');
});

it('E5 the store-refused button honours beforeVoid false', async () => {
  const beforeVoid = vi.fn(() => false), afterVoid = vi.fn();
  const { ids: [id], record } = await start({ refused: true, beforeVoid, afterVoid });
  await act(async () => { press(`tender-leg-${id}-refused-void`); });
  expect(beforeVoid).toHaveBeenCalledOnce();
  expect(afterVoid).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
  expect(sale.order.payments.find(p => p.id === id)?.status).toBe('captured');
});

it.each(['ledger', 'view', 'refused'])('F1 %s voids earlier cash without calling afterVoid alone', async surface => {
  const afterVoid = vi.fn(), refused = surface === 'refused';
  const { ids: [id], button } = await start({ refused, net: refused, afterVoid });
  if (surface === 'view') click('Back');
  await act(async () => { press(refused ? `tender-leg-${id}-refused-void` : surface === 'view' ? confirm : button); });
  await waitFor(() => expect(sale.order.payments.find(p => p.id === id)?.status).toBe('voided'));
  expect(await movements()).toMatchObject([{ id: cashReturnId(id, 0), amountMinor: 400 }]);
  expect(afterVoid).not.toHaveBeenCalled();
});

it.each(['ledger', 'view'])('F2 %s keeps earlier cash on closing without calling afterVoid alone', async surface => {
  const afterVoid = vi.fn();
  const { button, record } = await start({ afterVoid });
  record.mockResolvedValueOnce('closing');
  if (surface === 'view') click('Back');
  await act(async () => { press(surface === 'view' ? confirm : button); });
  expect(record).toHaveBeenCalledOnce();
  expect(screen.queryByTestId('tender-cancel-view')).toBeNull();
  expect(screen.getByText(EARLIER_CASH_CLOSING)).toBeTruthy();
  expect(sale.order.payments[0].status).toBe('captured');
  expect(afterVoid).not.toHaveBeenCalled();
});

it('F3 the store-refused button reports the void after beforeVoid approves', async () => {
  const beforeVoid = vi.fn(() => true), afterVoid = vi.fn();
  const { ids: [id] } = await start({ refused: true, net: true, beforeVoid, afterVoid });
  const leg = sale.order.payments.find(p => p.id === id);
  await act(async () => { press(`tender-leg-${id}-refused-void`); });
  expect(beforeVoid).toHaveBeenCalledWith(leg);
  expect(afterVoid).toHaveBeenCalledOnce();
  expect(afterVoid).toHaveBeenCalledWith(leg, true);
});
