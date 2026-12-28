// #3396 cause 3: a completion that fails before its order exists keeps the payment the cashier just confirmed.
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, type Payment, restoreOrderDraft, writeOrderDraft } from '../order';
import { posOrderCollection, uuidv7 } from '../pos-order';
import { registerSessionCreator } from '../register/schemas';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { EARLIER_CASH_ALREADY_RETURNED, EARLIER_CASH_UNPROVEN, HOLD_CANCEL_UNFINISHED, SALE_UNCHECKED, useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const at = '2026-12-23T10:00:00.000Z', registerId = 'register-1', sessionId = 's1';
type Options = Partial<Parameters<typeof useSale>[1]>;
let db: RxDatabase;
beforeEach(async () => {
  db = await createRxDatabase({ name: `fails${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

function mount(options: Options = {}) {
  return renderHook((overrides: Options) => useSale(pricing, { registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 },
    session: { id: sessionId, sessions: db.register_sessions }, orders: db.pos_orders,
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); }, ...options, ...overrides,
  }), { initialProps: {}, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
}
/** A parked sale of 10.00 that holds 4.00 cash, resumed. */
async function resumed(options: Options = {}, payment: Partial<Payment> = {}) {
  const b = createOrderBuilder({ currency: 'EUR', taxContext });
  b.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  b.addPayment({ id: uuidv7(), method: 'cash', amountMinor: 400, takenAt: at, sessionId, ...payment });
  await writeOrderDraft(db.pos_drafts, b.getSnapshot());
  const till = mount({ drafts: db.pos_drafts, ...options });
  let refused: string | null = 'not asked';
  await act(async () => { refused = await till.result.current.resume(b.getSnapshot().id); });
  expect(refused).toBeNull();
  return { ...till, id: b.getSnapshot().id };
}
const failOnce = () => vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
type Till = Awaited<ReturnType<typeof resumed>>;
const complete = ({ result }: Till) => act(async () => { await result.current.complete(); });
const FAILED = 'The sale could not be saved: disk gone';

describe('a completion that fails before its order exists', () => {
  it.each([
    ['card, then another method', 'external', (t: Till) => t.result.current.startTender('cash')],
    ['card, then the cart', 'external', (t: Till) => t.result.current.cancelTender()],
    ['cash, then another method', 'cash', (t: Till) => t.result.current.startTender('external')],
    ['cash, then the cart', 'cash', (t: Till) => t.result.current.cancelTender()],
  ] as const)('CF1 %s: the confirmed 6.00 stays', async (_, method, leave) => {
    const till = await resumed(), { result } = till;
    act(() => result.current.startTender(method));
    if (method === 'cash') act(() => result.current.setTender({ method: 'cash', amountMinor: 600 }));
    expect(result.current.order).toMatchObject({ balanceDueMinor: 0 });
    failOnce();
    await complete(till);
    expect(result.current).toMatchObject({ error: FAILED, saving: false });
    act(() => leave(till));
    expect(result.current.order).toMatchObject({ balanceDueMinor: 0, payments: [{ amountMinor: 400 }, { method, amountMinor: 600, takenAt: expect.any(String), sessionId }] });
    act(() => result.current.newSale());
    expect(result.current.order.payments).toHaveLength(2);
  });

  it('CF2 a restart after the failure brings the confirmed payment back as taken', async () => {
    const till = await resumed(), { result } = till;
    act(() => result.current.startTender('external'));
    failOnce();
    await complete(till);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    till.unmount();
    const next = mount({ drafts: db.pos_drafts });
    await waitFor(() => expect(next.result.current.restored).not.toBeNull());
    expect(next.result.current.enteredPayment).toBeNull();
    expect(next.result.current.order).toMatchObject({ balanceDueMinor: 0, payments: [{ amountMinor: 400 }, { method: 'external', amountMinor: 600 }] });
  });

  it('CF3 cash keeps the amount taken, tendered and given back through a successful retry', async () => {
    const till = await resumed(), { result } = till;
    act(() => result.current.setTender({ method: 'cash', amountMinor: 1000 }));
    const { id } = result.current.order.payments[1];
    failOnce();
    await complete(till);
    const cash = { id, method: 'cash', amountMinor: 600, tenderedMinor: 1000, changeMinor: 400, sessionId };
    expect(result.current).toMatchObject({ error: FAILED, order: { balanceDueMinor: 0, changeDueMinor: 0,
      payments: [{ amountMinor: 400 }, { ...cash, takenAt: expect.any(String) }] } });
    const { takenAt } = result.current.order.payments[1];
    await complete(till);
    expect(result.current.stage.kind).toBe('receipt');
    const stored = await db.pos_orders.find().exec();
    expect(stored).toHaveLength(1);
    expect(stored[0].toJSON().payments).toMatchObject([{ amountMinor: 400 }, { ...cash, takenAt }]);
  });

  it('CF4 two failed reads and a success keep the first press and the same payment', async () => {
    const till = await resumed(), { result } = till;
    act(() => result.current.startTender('external'));
    const { id } = result.current.order.payments[1];
    failOnce().mockRejectedValueOnce(new Error('disk gone'));
    await complete(till);
    expect(result.current.error).toBe(FAILED);
    const { takenAt } = result.current.order.payments[1];
    expect(takenAt).toEqual(expect.any(String));
    const payments = [{ amountMinor: 400 }, { id, takenAt, amountMinor: 600, sessionId }];
    expect(result.current.order.payments).toMatchObject(payments);
    await new Promise(resolve => setTimeout(resolve, 5));
    await complete(till);
    expect(result.current).toMatchObject({ error: FAILED, order: { payments } });
    await complete(till);
    expect(result.current.stage.kind).toBe('receipt');
    const stored = await db.pos_orders.find().exec();
    expect(stored).toHaveLength(1);
    expect(stored[0].toJSON().payments).toMatchObject(payments);
  });

  it('CF5 the original is read but the successors cannot be read: cancel keeps the payment', async () => {
    const till = await resumed({}, { reopened: true }), { result } = till;
    act(() => result.current.startTender('external'));
    const { id } = result.current.order.payments[1];
    const first = vi.spyOn(db.pos_orders.storageInstance, 'findDocumentsById'), second = failOnce();
    await complete(till);
    expect(first).toHaveBeenCalledWith([till.id], false);
    await expect(first.mock.results[0].value).resolves.toEqual([]);
    expect(first).toHaveBeenCalledBefore(second);
    expect(result.current.error).toBe(FAILED);
    act(() => result.current.cancelTender());
    expect(result.current.order.payments).toMatchObject([{ reopened: true }, { id, amountMinor: 600, takenAt: expect.any(String), sessionId }]);
  });

  it('CF6 the retry finds earlier cash was given back and keeps the new card payment', async () => {
    const earlierCashReturned = vi.fn().mockRejectedValueOnce(new Error('disk gone')).mockResolvedValue(true);
    const till = await resumed({ earlierCash: { earlierCashReturned, returnEarlierCash: vi.fn(), sessionsOff: () => false } }, { sessionId: 'earlier' });
    const { result } = till;
    act(() => result.current.startTender('external'));
    const { id } = result.current.order.payments[1];
    await complete(till);
    expect(result.current.error).toBe(EARLIER_CASH_UNPROVEN);
    const card = result.current.order.payments[1];
    expect(card).toMatchObject({ id, method: 'external', amountMinor: 600, takenAt: expect.any(String), sessionId });
    await complete(till);
    expect(result.current).toMatchObject({ error: EARLIER_CASH_ALREADY_RETURNED, order: { balanceDueMinor: 400,
      payments: [{ amountMinor: 400, status: 'voided' }, card] } });
  });

  it('CF7 orders unavailable at the press: cancel keeps the payment and the next press completes', async () => {
    const till = await resumed(), { result } = till;
    act(() => result.current.startTender('external'));
    const { id } = result.current.order.payments[1];
    till.rerender({ orders: null });
    await complete(till);
    expect(result.current.error).toBe(SALE_UNCHECKED);
    const card = result.current.order.payments[1];
    expect(card).toMatchObject({ id, amountMinor: 600, takenAt: expect.any(String), sessionId });
    act(() => result.current.cancelTender());
    expect(result.current.order.payments[1]).toEqual(card);
    till.rerender({ orders: db.pos_orders });
    await complete(till);
    expect(result.current.stage.kind).toBe('receipt');
    const stored = await db.pos_orders.find().exec();
    expect(stored).toHaveLength(1);
    expect(stored[0].toJSON().payments).toMatchObject([{ amountMinor: 400 }, { id, takenAt: card.takenAt }]);
  });

  it.each([['cash', 500], ['external', 500], ['external', 700]] as const)('CF8 %s of %i for 600 due stays pre-filled', async (method, amountMinor) => {
    const till = await resumed(), { result } = till;
    act(() => result.current.setTender({ method, amountMinor }));
    failOnce();
    await complete(till);
    expect(result.current.error).toBe(FAILED);
    expect(result.current.order.payments[1]).toMatchObject({ method, amountMinor });
    expect(result.current.order.payments[1].takenAt).toBeUndefined();
    act(() => result.current.cancelTender());
    expect(result.current.order.payments).toMatchObject([{ amountMinor: 400 }]);
  });

  it('CF9 after the original order read fails, change is not credit for a further line', async () => {
    const till = await resumed({}, { reopened: true }), { result } = till;
    act(() => result.current.setTender({ method: 'cash', amountMinor: 1000 }));
    vi.spyOn(db.pos_orders.storageInstance, 'findDocumentsById').mockRejectedValueOnce(new Error('disk gone'));
    await complete(till);
    expect(result.current.error).toBe(FAILED);
    expect(result.current.order.payments[1]).toMatchObject({ amountMinor: 600, tenderedMinor: 1000, changeMinor: 400, takenAt: expect.any(String) });
    // The till locks edits while a payment is live. Check the balance on the order it kept.
    const builder = restoreOrderDraft(result.current.order, { currency: 'EUR', taxContext });
    builder.addLine({ productId: 'mug', name: 'Mug', unitPrice: { amount: 300, currency: 'EUR' } });
    expect(builder.getSnapshot().balanceDueMinor).toBe(300);
  });

  it('CF10 an unfinished hold cancellation refuses without changing the order', async () => {
    const till = await resumed({}, { method: 'external', captureMode: 'server', paymentIntentId: 'pi_hold', captureBarred: true });
    const { result } = till;
    act(() => result.current.startTender('external'));
    const before = result.current.order;
    expect(before.payments[1]).toMatchObject({ method: 'external', amountMinor: 600 });
    expect(before.payments[1].takenAt).toBeUndefined();
    await complete(till);
    expect(result.current.error).toBe(HOLD_CANCEL_UNFINISHED);
    expect(result.current.order).toEqual(before);
  });

  it('CF11 a pending payment leaves the rest pre-filled when orders are unavailable', async () => {
    const till = await resumed(), { result } = till;
    act(() => { result.current.addTender({ method: 'external', amountMinor: 200, status: 'pending' }); });
    act(() => result.current.setTender({ method: 'cash', amountMinor: 600 }));
    till.rerender({ orders: null });
    await complete(till);
    expect(result.current.error).toBe(SALE_UNCHECKED);
    expect(result.current.order.payments).toMatchObject([{ amountMinor: 400 }, { status: 'pending', amountMinor: 200 }, { method: 'cash', amountMinor: 600 }]);
    expect(result.current.order.payments[2].takenAt).toBeUndefined();
  });
});
