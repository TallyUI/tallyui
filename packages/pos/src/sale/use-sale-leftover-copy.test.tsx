import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import { defaultPaymentMethods } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { createOrderBuilder, orderDraftSchema, parkedOrderSummaries$, writeOrderDraft, type Payment } from '../order';
import { createSimulatedDriver } from '../payment-driver';
import { finalizeOrder, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { registerFactsLogger } from '../register/facts';
import { registerSessionCreator } from '../register/schemas';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { finishedCopies, lateTaken, paymentMadeFrom, resumedSales, seenFinished } from './mounted-sales';
import {
  enteredNotCompleted, PARKED_SALE_UNCHECKED, PAYMENT_IN_MOTION, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_IN_MOTION,
  SALE_FINISHED_ELSEWHERE_PAID, SALE_UNCHECKED, useSale,
} from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing)), capabilities = { orderCreate: 12 };
const at = '2026-12-23T10:00:00.000Z', later = '2026-12-23T11:00:00.000Z', registerId = 'register-1', sessionId = 's1';
const live = { sessionId, registerId, at };
const storeOrder = { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' };
const cash = (takenAt = at): Payment => ({ id: uuidv7(), method: 'cash', amountMinor: 400, status: 'captured', takenAt, sessionId });
type Options = Partial<Parameters<typeof useSale>[1]>;
let db: RxDatabase;
const entries: LogEntry[] = [];
function restart() {
  finishedCopies.clear();
  lateTaken.clear();
  paymentMadeFrom.clear();
  resumedSales.clear();
  seenFinished.clear();
}
beforeEach(async () => {
  db = await createRxDatabase({ name: 'leftover' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
  entries.length = 0;
  registerFactsLogger.addSink({ id: 'leftover', levels: ['info', 'warn'], write: entry => entries.push(entry) });
});
afterEach(async () => {
  cleanup();
  restart();
  registerFactsLogger.removeSink('leftover');
  vi.restoreAllMocks();
  await db.remove();
});

function mount(initialProps: Options = {}) {
  const completed = vi.fn(async (order: PosOrder) => { await db.pos_orders.insert(order); });
  const hook = renderHook((options: Options) => useSale(pricing, {
    registerId, cashierRef: 'cashier@store.test', capabilities, session: { id: sessionId, sessions: db.register_sessions },
    drafts: db.pos_drafts, orders: db.pos_orders, autosave: false, onSaleCompleted: completed, ...options,
  }), { initialProps, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
  const sale = () => hook.result.current;
  const resume = (id: string) => act(() => sale().resume(id));
  const complete = () => act(() => sale().complete());
  return { ...hook, sale, resume, complete, completed };
}
function cart(leg?: Payment, store = false, id = uuidv7()) {
  const builder = createOrderBuilder({ id, currency: 'EUR', taxContext, ...(store ? { storeOrder } : {}) });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 400, currency: 'EUR' } });
  if (leg) builder.addPayment(leg);
  return builder.getSnapshot();
}
async function draft(leg?: Payment, options: Parameters<typeof writeOrderDraft>[3] = {}, store = false) {
  const order = cart(leg, store);
  await writeOrderDraft(db.pos_drafts, order, undefined, options);
  return order.id;
}
const store = (id: string, leg = cash(later)) => db.pos_orders.insert(finalizeOrder(cart(leg, false, id), { registerId, capabilities }));
const data = async (id: string) => (await db.pos_drafts.findOne(id).exec())?.toJSON().data;
const facts = () => entries.map(entry => entry.data?.context);
const restored = (id: string, outcome: string) => expect(facts()).toContainEqual(expect.objectContaining({ type: 'register.sale-restored', orderId: id, outcome }));
const failRead = () => vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('orders unavailable'));

describe('start-up', () => {
  it.each(['L1', 'L8'])('%s opens ordinary cash the order does not hold once orders are ready', async row => {
    const id = await draft(cash(), { live });
    await store(id);
    const before = await data(id);
    const { sale, rerender } = mount({ autosave: true, orders: row === 'L8' ? null : db.pos_orders });
    if (row === 'L8') {
      expect(await data(id)).toBe(before);
      expect(sale().order.lineItems).toEqual([]);
      expect(facts()).toEqual([]);
      rerender({ autosave: true });
    }
    await waitFor(() => expect(sale().restored).not.toBeNull());
    expect(sale()).toMatchObject({ order: { id, payments: [{ takenAt: at }] }, error: SALE_FINISHED_ELSEWHERE_PAID });
    restored(id, 'restored');
    await waitFor(async () => expect(JSON.parse(await data(id)).payments).toMatchObject([{ takenAt: at }]));
  });

  it('L2 removes cash held by time under a different id', async () => {
    const id = await draft(cash(), { live });
    await store(id, cash());
    const { sale } = mount({ autosave: true });
    await waitFor(() => restored(id, 'stored'));
    expect(await data(id)).toBeUndefined();
    expect(sale().order.lineItems).toEqual([]);
  });

  it.each(['L3', 'L4'])('%s only the same UUID accounts for the entered payment', async row => {
    const leg = cash(), paymentId = row === 'L4' ? leg.id : uuidv7();
    const id = await draft(undefined, { live, enteredPayment: { paymentId, method: 'cash', amountMinor: 400, at } });
    await store(id, leg);
    const { sale } = mount({ autosave: true });
    if (row === 'L4') {
      await waitFor(() => restored(id, 'stored'));
      expect(await data(id)).toBeUndefined();
    } else {
      await waitFor(() => expect(sale().enteredPayment?.sentence).toBe(enteredNotCompleted('€4.00')));
      expect(sale().order.id).toBe(id);
      restored(id, 'restored');
    }
  });

  it.each(['L5', 'L6'])('%s parks a legacy look-alike or store order instead of opening it', async row => {
    const leg: Payment = row === 'L5' ? { id: 'legacy', method: 'cash', amountMinor: 400, status: 'captured' } : cash();
    const id = await draft(leg, { live }, row === 'L6');
    await store(id);
    const { sale, resume } = mount({ autosave: true });
    await waitFor(() => expect(sale().demoted).toEqual([{ id, reason: 'not-restored' }]));
    expect(sale().order.lineItems).toEqual([]);
    restored(id, 'unfinished');
    expect(await firstValueFrom(parkedOrderSummaries$(db.pos_drafts))).toMatchObject([{ id }]);
    expect(JSON.parse(await data(id)).payments).toEqual([leg]);
    if (row === 'L5') {
      expect(await resume(id)).toBe(SALE_FINISHED_ELSEWHERE);
      expect(await data(id)).toBeUndefined();
    }
  });

  it('L7 a failed orders read leaves the drafts untouched', async () => {
    const id = await draft(cash(), { live });
    await store(id, cash());
    const before = await data(id);
    failRead();
    const { sale } = mount({ autosave: true });
    await waitFor(() => expect(facts()).toContainEqual(expect.objectContaining({ type: 'register.sale-autosave-failed' })));
    expect(await data(id)).toBe(before);
    expect(sale().order.lineItems).toEqual([]);
  });

  it('L9 keeps a payment in motion', async () => {
    const id = await draft({ ...cash(), method: 'external', status: 'pending' }, { live });
    await store(id);
    const { sale } = mount({ autosave: true });
    await waitFor(() => expect(sale().restored).not.toBeNull());
    expect(sale()).toMatchObject({ order: { id, payments: [{ status: 'pending' }] }, error: SALE_FINISHED_ELSEWHERE_IN_MOTION });
  });

  it('L10 removes only the second draft whose payment the order holds', async () => {
    const kept = await draft(cash(), { live }), held = await draft(cash(), { live: { ...live, at: later } });
    await store(kept);
    await store(held, cash());
    const { sale } = mount({ autosave: true });
    await waitFor(() => expect(sale().order.id).toBe(kept));
    await waitFor(() => restored(kept, 'restored'));
    restored(held, 'stored');
    expect(await data(held)).toBeUndefined();
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
  });

  it('S1 removes a legacy payment known only through paymentMadeFrom after reopening the page', async () => {
    const leg: Payment = { id: 'legacy', method: 'cash', amountMinor: 400, status: 'captured' };
    const id = await draft(undefined, { enteredPayment: { paymentId: leg.id, method: 'cash', amountMinor: 400, at } });
    const first = mount();
    expect(await first.resume(id)).toBeNull();
    act(() => { expect(first.sale().settleEnteredPayment(true)).toBeNull(); });
    await first.complete();
    expect(first.sale().stage.kind).toBe('receipt');
    const [stored] = first.completed.mock.calls[0][0].payments;
    expect(stored.id).not.toBe(leg.id);
    expect(stored.takenAt).toBeDefined();
    expect(paymentMadeFrom.get(stored.id)).toBe(leg.id);
    first.unmount();
    await writeOrderDraft(db.pos_drafts, cart(leg, false, id), undefined, { live });
    mount({ autosave: true });
    await waitFor(() => restored(id, 'stored'));
    expect(await data(id)).toBeUndefined();
  });

  it('S2 removes a draft when only the second order holds its payment', async () => {
    const leg = cash(), id = await draft(leg, { live });
    await store(id);
    await store(id, leg);
    mount({ autosave: true });
    await waitFor(() => restored(id, 'stored'));
    expect(await data(id)).toBeUndefined();
  });

  it('S3 parks a legacy look-alike from another session as not-restored', async () => {
    const leg: Payment = { id: 'legacy', method: 'cash', amountMinor: 400, status: 'captured' };
    const id = await draft(leg, { live: { ...live, sessionId: 's2' } });
    await store(id);
    const { sale } = mount({ autosave: true });
    await waitFor(() => expect(sale().demoted).toEqual([{ id, reason: 'not-restored' }]));
    expect(await firstValueFrom(parkedOrderSummaries$(db.pos_drafts))).toMatchObject([{ id }]);
    expect(JSON.parse(await data(id)).payments).toEqual([leg]);
  });
});

async function reader(sale: ReturnType<typeof useSale>) {
  const driver = createSimulatedDriver(), collect = vi.spyOn(driver, 'collect');
  const [base] = defaultPaymentMethods();
  const method = { ...base, id: 'card', kind: 'card', capture: { ...base.capture, mode: 'server' } } as typeof base;
  const result = await act(() => sale.collectTerminalLeg({ driver, method, amountMinor: 200, transport: 'bluetooth' }));
  expect(collect).not.toHaveBeenCalled();
  return result;
}

describe('resume', () => {
  it('R1 opens with the give-back sentence and clears after a void', async () => {
    const leg = cash(), id = await draft(leg);
    await store(id);
    const { sale, resume, complete, completed } = mount();
    expect(await resume(id)).toBeNull();
    expect(sale()).toMatchObject({ error: SALE_FINISHED_ELSEWHERE_PAID, order: { id } });
    expect(await act(() => sale().voidTender(leg.id))).toBe(true);
    await complete();
    expect(sale()).toMatchObject({ error: SALE_FINISHED_ELSEWHERE, order: { lineItems: [] } });
    expect(completed).not.toHaveBeenCalled();
  });

  it('R2 removes a finished sale without payments', async () => {
    const id = await draft();
    await store(id);
    const { sale, resume } = mount();
    expect(await resume(id)).toBe(SALE_FINISHED_ELSEWHERE);
    expect(sale().order.lineItems).toEqual([]);
    expect(await data(id)).toBeUndefined();
  });

  it('R3 opens with no message and no watch when there is no order', async () => {
    const id = await draft(), reads = vi.spyOn(db.pos_orders.storageInstance, 'query');
    const { sale, resume } = mount();
    expect(await resume(id)).toBeNull();
    expect(sale()).toMatchObject({ error: null, finishedElsewhere: null, order: { id } });
    expect(reads).toHaveBeenCalledOnce();
  });

  it.each(['R4', 'R5'])('%s refuses without changing the draft when the read fails or orders are not ready', async row => {
    const id = await draft(cash()), before = await data(id);
    const { sale, resume, rerender } = mount(row === 'R5' ? { orders: null } : {});
    if (row === 'R4') failRead();
    expect(await resume(id)).toBe(PARKED_SALE_UNCHECKED);
    expect(await data(id)).toBe(before);
    expect(sale().order.lineItems).toEqual([]);
    rerender({});
    expect(await resume(id)).toBeNull();
    expect(sale().order.id).toBe(id);
  });

  it.each([true, false])('R6 opens a store order without asking orders, ready %s', async ready => {
    const id = await draft(undefined, {}, true);
    await store(id);
    const reads = vi.spyOn(db.pos_orders.storageInstance, 'query');
    const { sale, resume } = mount(ready ? {} : { orders: null });
    expect(await resume(id)).toBeNull();
    expect(sale().order.storeOrder).toEqual(storeOrder);
    expect(reads).not.toHaveBeenCalled();
  });

  it('R7 the open copy refuses a reader, allows Back and parks with its cash', async () => {
    const leg = { ...cash(), amountMinor: 200 }, id = await draft(leg);
    await store(id);
    const { sale, resume } = mount();
    expect(await resume(id)).toBeNull();
    await waitFor(() => expect(sale().finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_PAID));
    act(() => sale().startTender('cash'));
    expect(await reader(sale())).toMatchObject({ outcome: 'refused' });
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    act(() => sale().cancelTender());
    expect(sale().stage.kind).toBe('cart');
    expect(await act(() => sale().park())).toBeNull();
    expect(JSON.parse(await data(id)).payments).toMatchObject([{ id: leg.id }]);
  });
});

describe('completion', () => {
  it.each([true, false])('C1 rechecks a resumed ordinary sale and keeps only unheld cash, held %s', async held => {
    const leg = cash(), id = await draft(leg);
    const { sale, resume, complete, completed } = mount();
    expect(await resume(id)).toBeNull();
    await store(id, held ? cash() : cash(later));
    expect(sale().finishedElsewhere).toBeNull();
    await complete();
    expect(completed).not.toHaveBeenCalled();
    expect(sale().error).toBe(held ? SALE_FINISHED_ELSEWHERE : SALE_FINISHED_ELSEWHERE_PAID);
    expect(sale().order.payments.map(p => p.id)).toEqual(held ? [] : [leg.id]);
    if (!held) await waitFor(() => expect(sale().finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_PAID));
  });

  it('C2 refuses with orders null, then checks again when ready', async () => {
    const id = await draft(cash());
    const { sale, resume, complete, completed, rerender } = mount();
    expect(await resume(id)).toBeNull();
    const before = sale().order;
    rerender({ orders: null });
    await complete();
    expect(sale().error).toBe(SALE_UNCHECKED);
    expect(sale().order).toBe(before);
    expect(completed).not.toHaveBeenCalled();
    await store(id);
    rerender({});
    await complete();
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    expect(completed).not.toHaveBeenCalled();
  });

  it('C2 orders not ready also refuses a resumed entry before the usual payment question', async () => {
    const id = await draft(undefined, { enteredPayment: { paymentId: uuidv7(), method: 'cash', amountMinor: 400, at } });
    const { sale, resume, complete, completed, rerender } = mount();
    expect(await resume(id)).toBeNull();
    rerender({ orders: null });
    await complete();
    expect(sale().error).toBe(SALE_UNCHECKED);
    expect(sale().enteredPayment?.sentence).toBe(enteredNotCompleted('€4.00'));
    expect(completed).not.toHaveBeenCalled();
  });

  it('C3 a new ordinary sale never asks orders', async () => {
    const { sale, complete } = mount();
    const reads = vi.spyOn(db.pos_orders.storageInstance, 'query');
    act(() => {
      sale().addCustomLine({ name: 'Item', priceMinor: 400, taxStatus: 'none' });
      sale().setTender({ method: 'cash', amountMinor: 400 });
    });
    await complete();
    expect(sale().stage.kind).toBe('receipt');
    expect(reads).not.toHaveBeenCalled();
  });

  async function failedSave(options: Options = { orders: undefined }) {
    const leg = cash(), id = await draft(leg);
    const till = mount(options);
    expect(await till.resume(id)).toBeNull();
    till.completed.mockRejectedValueOnce(new Error('save failed'));
    await till.complete();
    expect(till.sale().error).toContain('save failed');
    expect(till.completed).toHaveBeenCalledOnce();
    return { ...till, id, leg, pending: till.completed.mock.calls[0][0] };
  }

  it('C4 Retry drops the pending order when another order finished the sale and allows a void', async () => {
    const { sale, complete, completed, id, leg, rerender } = await failedSave();
    await store(id);
    rerender({});
    await complete();
    expect(completed).toHaveBeenCalledOnce();
    expect(sale()).toMatchObject({ saving: false, error: SALE_FINISHED_ELSEWHERE_PAID, order: { id } });
    expect(await act(() => sale().voidTender(leg.id))).toBe(true);
    expect(await act(() => sale().park())).toBeNull();
  });

  it.each(['C5', 'C6'])('%s Retry delivers the pending order once when it is stored or no order exists', async row => {
    const { sale, complete, completed, pending, rerender } = await failedSave();
    if (row === 'C5') await db.pos_orders.insert(pending);
    completed.mockResolvedValueOnce(undefined);
    rerender({});
    await complete();
    expect(completed).toHaveBeenCalledTimes(2);
    expect(completed.mock.calls[1][0]).toBe(pending);
    expect(sale().stage.kind).toBe('receipt');
  });

  it('C4 Retry stays pending on null or a failed read and clears if the other order holds the cash', async () => {
    const { sale, complete, completed, id, rerender } = await failedSave();
    rerender({ orders: null });
    await complete();
    expect(sale()).toMatchObject({ saving: true, error: SALE_UNCHECKED });
    rerender({});
    const read = failRead();
    await complete();
    expect(read).toHaveBeenCalledOnce();
    expect(sale()).toMatchObject({ saving: true, error: SALE_UNCHECKED });
    await store(id, cash());
    await complete();
    expect(completed).toHaveBeenCalledOnce();
    expect(sale()).toMatchObject({ saving: false, error: SALE_FINISHED_ELSEWHERE, order: { lineItems: [] } });
  });

  it.each(['V1', 'V2', 'V3'])('%s checks a resumed payment in motion before asking for a void', async row => {
    const leg: Payment = { ...cash(), method: 'external', status: 'pending' }, id = await draft(leg);
    if (row === 'V1') await store(id);
    const { sale, resume, complete, completed, rerender } = mount(row === 'V2' ? {} : { orders: undefined });
    expect(await resume(id)).toBeNull();
    if (row === 'V2') await store(id);
    rerender({});
    expect(sale().finishedElsewhere).toBeNull();
    await complete();
    expect(completed).not.toHaveBeenCalled();
    if (row === 'V3') {
      expect(sale()).toMatchObject({ error: PAYMENT_IN_MOTION, finishedElsewhere: null, order: { id } });
      return;
    }
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_IN_MOTION);
    await waitFor(() => expect(sale().finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_IN_MOTION));
    expect(await act(() => sale().voidTender(leg.id))).toBe(true);
    expect(await act(() => sale().park())).toBeNull();
  });

  it.each(['V4', 'V5'])('%s checks for the entered payment id before asking about it', async row => {
    const leg = cash(), id = await draft(undefined, { enteredPayment: { paymentId: leg.id, method: 'cash', amountMinor: 400, at } });
    const { sale, resume, complete, completed } = mount();
    expect(await resume(id)).toBeNull();
    expect(sale().enteredPayment?.sentence).toBe(enteredNotCompleted('€4.00'));
    if (row === 'V4') await store(id, leg);
    await complete();
    expect(completed).not.toHaveBeenCalled();
    if (row === 'V4') {
      expect(sale()).toMatchObject({ error: SALE_FINISHED_ELSEWHERE, order: { lineItems: [] } });
      expect(sale().enteredPayment).toBeNull();
    } else {
      expect(sale()).toMatchObject({ error: enteredNotCompleted('€4.00'), order: { id } });
      expect(sale().enteredPayment?.sentence).toBe(enteredNotCompleted('€4.00'));
    }
  });

  it.each([1, 2])('V6 Retry drops the pending order after %i failed saves if another order finished the sale', async failures => {
    const { sale, complete, completed, id, leg } = await failedSave({});
    if (failures === 2) {
      completed.mockRejectedValueOnce(new Error('retry failed'));
      await complete();
      expect(sale().error).toContain('retry failed');
    }
    await store(id);
    await complete();
    expect(completed).toHaveBeenCalledTimes(failures);
    expect(sale()).toMatchObject({ saving: false, error: SALE_FINISHED_ELSEWHERE_PAID, order: { id } });
    expect(await act(() => sale().voidTender(leg.id))).toBe(true);
  });

  it('V7 Retry delivers the same pending order if it was stored', async () => {
    const { sale, complete, completed, pending } = await failedSave({});
    await db.pos_orders.insert(pending);
    completed.mockResolvedValueOnce(undefined);
    await complete();
    expect(completed).toHaveBeenCalledTimes(2);
    expect(completed.mock.calls[1][0]).toBe(pending);
    expect(sale().stage.kind).toBe('receipt');
  });

  it('V11 Retry delivers the pending order when it and another order of the sale are both stored', async () => {
    const { sale, complete, completed, id, pending } = await failedSave({});
    await db.pos_orders.insert(pending);
    await store(id);
    completed.mockResolvedValueOnce(undefined);
    await complete();
    expect(completed).toHaveBeenCalledTimes(2);
    expect(completed.mock.calls[1][0]).toBe(pending);
    expect(sale().stage.kind).toBe('receipt');
  });

  it('V12 a payment in motion gets the save error, not "finish it", when the orders cannot be read', async () => {
    const id = await draft({ ...cash(), method: 'external', status: 'pending' });
    const { sale, resume, complete, completed } = mount();
    expect(await resume(id)).toBeNull();
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk'));
    await complete();
    expect(completed).not.toHaveBeenCalled();
    expect(sale()).toMatchObject({ error: 'The sale could not be saved: disk', order: { id } });
    await complete();
    expect(sale().error).toBe(PAYMENT_IN_MOTION);
    expect(seenFinished.has(id)).toBe(false);
  });

  it('V13 a resumed store order is completed without asking the orders', async () => {
    const leg = cash(), id = await draft(leg, {}, true);
    const { sale, resume, complete } = mount({ orders: null });
    expect(await resume(id)).toBeNull();
    await complete();
    expect(sale().error).not.toBe(SALE_UNCHECKED);
    expect(sale().stage.kind).toBe('receipt');
  });

  it('V8 C6 a checked completion retries after one read when no order is stored', async () => {
    const { sale, complete, completed } = await failedSave({});
    const reads = vi.spyOn(db.pos_orders.storageInstance, 'query');
    await complete();
    expect(completed).toHaveBeenCalledTimes(2);
    expect(sale().stage.kind).toBe('receipt');
    expect(reads).toHaveBeenCalledOnce();
  });

  it('V9 Retry stays pending on null and a failed read, then reads again and delivers', async () => {
    const { sale, complete, completed, pending, rerender } = await failedSave({});
    rerender({ orders: null });
    await complete();
    expect(sale()).toMatchObject({ saving: true, error: SALE_UNCHECKED });
    expect(completed).toHaveBeenCalledOnce();
    rerender({});
    const reads = failRead();
    await complete();
    expect(reads).toHaveBeenCalledOnce();
    expect(sale()).toMatchObject({ saving: true, error: SALE_UNCHECKED });
    expect(completed).toHaveBeenCalledOnce();
    await complete();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(completed).toHaveBeenCalledTimes(2);
    expect(completed.mock.calls[1][0]).toBe(pending);
    expect(sale().stage.kind).toBe('receipt');
  });

  it('V10 Retry delivers a new sale without reading orders', async () => {
    const { sale, complete, completed } = mount();
    act(() => {
      sale().addCustomLine({ name: 'Item', priceMinor: 400, taxStatus: 'none' });
      sale().setTender({ method: 'cash', amountMinor: 400 });
    });
    completed.mockRejectedValueOnce(new Error('save failed'));
    await complete();
    expect(sale().error).toContain('save failed');
    const reads = vi.spyOn(db.pos_orders.storageInstance, 'query');
    await complete();
    expect(completed).toHaveBeenCalledTimes(2);
    expect(completed.mock.calls[1][0]).toBe(completed.mock.calls[0][0]);
    expect(sale().stage.kind).toBe('receipt');
    expect(reads).not.toHaveBeenCalled();
  });

  it('C7 removing the order allows completion of the copy', async () => {
    const id = await draft(cash()), stored = await store(id);
    const { sale, resume, complete, completed } = mount();
    expect(await resume(id)).toBeNull();
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    await act(() => stored.remove());
    await complete();
    expect(completed).toHaveBeenCalledOnce();
    expect(sale().stage.kind).toBe('receipt');
  });

  it('C8 finds a later order before asking the reader', async () => {
    const id = await draft();
    const { sale, resume } = mount();
    expect(await resume(id)).toBeNull();
    act(() => sale().startTender('cash'));
    await store(id);
    expect(await reader(sale())).toMatchObject({ outcome: 'failed', failureReason: 'finished_elsewhere' });
    await waitFor(() => expect(sale().finishedElsewhere).not.toBeNull());
  });
});

it('M4 an unmarked draft has no key and a string mark does not prevent completion', async () => {
  const id = await draft(cash()), doc = await db.pos_drafts.findOne(id).exec();
  const saved = JSON.parse(doc.data);
  expect(saved).not.toHaveProperty('finishedCopy');
  await doc.incrementalPatch({ data: JSON.stringify({ ...saved, finishedCopy: 'yes' }) });
  const { sale, resume, complete } = mount({ orders: undefined });
  expect(await resume(id)).toBeNull();
  expect(sale().order).not.toHaveProperty('finishedCopy');
  await complete();
  expect(sale().stage.kind).toBe('receipt');
});

it('M6 the true mark stays out of the cart snapshot and the stored order', async () => {
  const order = cart(cash());
  finishedCopies.add(order.id);
  await writeOrderDraft(db.pos_drafts, order);
  expect(JSON.parse(await data(order.id)).finishedCopy).toBe(true);
  restart();
  const { sale, resume } = mount({ orders: undefined });
  expect(await resume(order.id)).toBeNull();
  expect(sale().order).not.toHaveProperty('finishedCopy');
  const stored = await db.pos_orders.insert(finalizeOrder(sale().order, { registerId, capabilities }));
  expect(stored.toJSON()).not.toHaveProperty('finishedCopy');
});

describe('entered payments', () => {
  it('E1 parking a new equal payment on a marked copy preserves the question across unmount', async () => {
    const id = await draft();
    finishedCopies.add(id);
    const first = mount({ orders: undefined });
    expect(await first.resume(id)).toBeNull();
    await store(id);
    act(() => first.sale().setTender({ method: 'cash', amountMinor: 400 }));
    expect(await act(() => first.sale().park())).toBeNull();
    first.unmount();
    const next = mount();
    expect(await next.resume(id)).toBeNull();
    expect(next.sale().enteredPayment?.sentence).toBe(enteredNotCompleted('€4.00'));
  });

  it.each(['cash', 'external'] as const)('E2 a new %s payment is not held by an unknown equal payment', async method => {
    const id = await draft(), { sale, resume, complete, completed } = mount();
    expect(await resume(id)).toBeNull();
    const other = { ...cash(), method };
    await store(id, other);
    act(() => sale().setTender({ method, amountMinor: 400 }));
    expect(sale().order.payments[0].id).not.toBe(other.id);
    await complete();
    expect(sale().error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    expect(completed).not.toHaveBeenCalled();
  });

  it.each([true, false])('E3 a previous entry still asks after a different equal payment this run, via hook %s', async viaHook => {
    const order = cart(), first = mount();
    await writeOrderDraft(db.pos_drafts, order);
    expect(await first.resume(order.id)).toBeNull();
    act(() => first.sale().setTender({ method: 'cash', amountMinor: 400 }));
    expect(await act(() => first.sale().park())).toBeNull();
    const saved = JSON.parse(await data(order.id));
    first.unmount();
    restart();
    if (viaHook) {
      await writeOrderDraft(db.pos_drafts, order);
      const other = mount();
      expect(await other.resume(order.id)).toBeNull();
      act(() => other.sale().setTender({ method: 'cash', amountMinor: 400 }));
      await other.complete();
      expect(other.sale().stage.kind).toBe('receipt');
      other.unmount();
      await writeOrderDraft(db.pos_drafts, order, undefined, { enteredPayment: saved.enteredPayment });
    } else await store(order.id);
    const next = mount();
    expect(await next.resume(order.id)).toBeNull();
    expect(next.sale().enteredPayment?.sentence).toBe(enteredNotCompleted('€4.00'));
  });
});

describe('the finished sale\'s payment method was changed (#3623)', () => {
  /** The finished sale holds the copy's cash, and a confirmed change has since made it a card payment. */
  async function changed(id: string) {
    await store(id, cash());
    const row = (await db.pos_orders.findOne({ selector: { saleId: id } }).exec())!;
    await row.incrementalPatch({ payments: row.toMutableJSON().payments.map((payment: PosOrder['payments'][number]) => ({ ...payment,
      method: 'external', methodId: 'pos_card', correctedFrom: [{ method: 'cash', methodId: 'pos_cash', by: '7', at: later, storePaymentId: 'store-1' }] })) });
  }

  it('OWC10 removes the leftover copy at start', async () => {
    const id = await draft(cash(), { live });
    await changed(id);
    const { sale } = mount({ autosave: true });
    await waitFor(() => restored(id, 'stored'));
    expect(await data(id)).toBeUndefined();
    expect(sale().order.lineItems).toEqual([]);
  });

  it('OWC11 a parked copy is not opened to give the money back', async () => {
    const id = await draft(cash());
    await changed(id);
    const { sale, resume } = mount();
    expect(await resume(id)).toBe(SALE_FINISHED_ELSEWHERE);
    expect(sale().order.id).not.toBe(id);
    expect(await data(id)).toBeUndefined();
  });
});
