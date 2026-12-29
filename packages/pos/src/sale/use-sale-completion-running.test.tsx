// #3396 cause 4: a sale whose completion is still running is never restored, resumed or completed beside it.
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import { createOrderBuilder, orderDraftSchema, PARKED_SALE_SAVING, parkedOrderSummaries$, writeOrderDraft } from '../order';
import { finalizeOrder, posOrderCollection, reopenRefusedOrder, uuidv7, type PosOrder } from '../pos-order';
import { registerSessionCreator } from '../register/schemas';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { mountedSales, registerCompletion } from './mounted-sales';
import { SALE_FINISHED_ELSEWHERE, SALE_SAVING, useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const at = '2026-12-23T10:00:00.000Z', registerId = 'register-1', sessionId = 's1';
type Options = Partial<Parameters<typeof useSale>[1]>;
let db: RxDatabase;
beforeEach(async () => {
  db = await createRxDatabase({ name: `kept${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

function mount(initialProps: Options = {}) {
  return renderHook((options: Options) => useSale(pricing, { registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 },
    session: { id: sessionId, sessions: db.register_sessions }, orders: db.pos_orders, drafts: db.pos_drafts,
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); }, ...options,
  }), { initialProps, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
}
/** A stored sale of 10.00 holding `held` in cash: parked, or left live by a till that went away. */
async function stored(held: number, live = false) {
  const b = createOrderBuilder({ currency: 'EUR', taxContext });
  b.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  if (held) b.addPayment({ id: uuidv7(), method: 'cash', amountMinor: held, takenAt: at, sessionId });
  await writeOrderDraft(db.pos_drafts, b.getSnapshot(), undefined, live ? { live: { sessionId, registerId, at } } : {});
  return b.getSnapshot().id;
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
const restored = (till: ReturnType<typeof mount>) => waitFor(() => expect(till.result.current.restored).not.toBeNull());
const revision = async (id: string) => (await db.pos_drafts.findOne(id).exec())!.revision;

async function saving(reopened?: string) {
  const id = reopened ?? await stored(1000, true);
  let release!: (land: boolean) => void;
  const waiting = new Promise<boolean>(resolve => { release = resolve; });
  const save = vi.fn(async (sold: PosOrder) => {
    if (!await waiting) throw new Error('save failed');
    await db.pos_orders.insert(sold);
  });
  const first = mount({ onSaleCompleted: save });
  if (reopened) await act(async () => { expect(await first.result.current.resume(id)).toBeNull(); });
  else await restored(first);
  await settle();
  let running!: Promise<void>;
  act(() => { running = first.result.current.complete(); });
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  await settle();
  return { first, id, finish: (land: boolean) => act(async () => { release(land); await running; }) };
}

describe('a completion still running when the till mounts again', () => {
  it('R1 the save lands after the till went away: the sale is stored once', async () => {
    const id = await stored(1000, true);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const slow = async (sold: PosOrder) => { await waiting; await db.pos_orders.insert(sold); };
    const first = mount({ onSaleCompleted: slow });
    await restored(first);
    await settle();
    let running!: Promise<unknown>;
    act(() => { running = Promise.resolve(first.result.current.complete()); });
    await settle();
    expect(first.result.current.saving).toBe(true);
    first.unmount();
    const second = mount();
    await settle();
    expect(second.result.current.order.lineItems).toHaveLength(0);
    await act(async () => { await second.result.current.complete(); });
    await act(async () => { release(); await running; });
    await settle();
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
    expect(second.result.current.order.lineItems).toHaveLength(0);
    expect(second.result.current.order.payments).toHaveLength(0);
  });

  it('R2 a rejected save restores the paid sale and the next completion stores it once', async () => {
    const { first, id, finish } = await saving();
    first.unmount();
    const second = mount();
    await settle();
    expect(second.result.current.restored).toBeNull();
    await finish(false);
    await restored(second);
    expect(second.result.current.order).toMatchObject({ id, payments: [{ method: 'cash', amountMinor: 1000, takenAt: at }] });
    await act(async () => { await second.result.current.complete(); });
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('R15 a rejected save of a filled-in last payment comes back as a question, and one order is stored', async () => {
    const id = await stored(400, true);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const save = vi.fn(async () => { await waiting; throw new Error('save failed'); });
    const first = mount({ onSaleCompleted: save });
    await restored(first);
    await settle();
    act(() => { first.result.current.startTender('external'); });
    let running!: Promise<void>;
    act(() => { running = first.result.current.complete(); });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    first.unmount();
    const second = mount();
    await settle();
    expect(second.result.current.restored).toBeNull();
    await act(async () => { release(); await running; });
    await restored(second);
    expect(second.result.current.order).toMatchObject({ id, paidMinor: 400, balanceDueMinor: 600 });
    expect(second.result.current.enteredPayment).toMatchObject({ amountMinor: 600 });
    act(() => { expect(second.result.current.settleEnteredPayment(true)).toBeNull(); });
    await act(async () => { await second.result.current.complete(); });
    // A reopened sale is stored as a new order that names the sale it finishes.
    expect(await db.pos_orders.find().exec()).toMatchObject([{ saleId: id }]);
  });

  it('R3 a save still running at the second till’s timeout leaves the sale parked and refuses resume', async () => {
    const { first, id, finish } = await saving();
    first.unmount();
    const second = mount({ saveTimeoutMs: 20 });
    await waitFor(() => expect(second.result.current.demoted).toEqual([{ id, reason: 'not-restored' }]));
    // The till did not try to open it by itself, so no refusal is shown for something nobody pressed.
    expect(second.result.current.error).toBeFalsy();
    expect(second.result.current.order.lineItems).toHaveLength(0);
    expect(second.result.current.order.payments).toHaveLength(0);
    expect(await firstValueFrom(parkedOrderSummaries$(db.pos_drafts))).toMatchObject([{ id }]);
    const before = await revision(id);
    await act(async () => { expect(await second.result.current.resume(id)).toBe(PARKED_SALE_SAVING); });
    expect(second.result.current.error).toBe(PARKED_SALE_SAVING);
    expect(await revision(id)).toBe(before);
    await finish(true);
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('R4 once the save has landed the parked copy is refused as finished and leaves the list', async () => {
    const { first, id, finish } = await saving();
    first.unmount();
    const save = vi.fn(async (sold: PosOrder) => { await db.pos_orders.insert(sold); });
    const second = mount({ saveTimeoutMs: 20, onSaleCompleted: save });
    await waitFor(() => expect(second.result.current.demoted).toEqual([{ id, reason: 'not-restored' }]));
    await finish(true);
    await act(async () => {
      expect(await second.result.current.resume(id)).toBe(SALE_FINISHED_ELSEWHERE);
    });
    expect(second.result.current.order.lineItems).toEqual([]);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('R5 the first till leaves during the read before the order is built', async () => {
    const id = await stored(1000, true);
    const save = vi.fn(async (sold: PosOrder) => { await db.pos_orders.insert(sold); });
    const first = mount({ onSaleCompleted: save });
    await restored(first);
    await settle();
    let release!: () => void, running!: Promise<void>;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
    const read = vi.spyOn(storage, 'query').mockImplementationOnce(async prepared => { await waiting; return query(prepared); });
    act(() => { running = first.result.current.complete(); });
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(save).not.toHaveBeenCalled();
    first.unmount();
    const second = mount();
    await settle();
    expect(second.result.current.order.lineItems).toHaveLength(0);
    await act(async () => { await second.result.current.complete(); });
    await act(async () => { release(); await running; });
    await settle();
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
    expect(second.result.current.order.lineItems).toHaveLength(0);
  });

  it('R6 a rejected save leaves a new cart alone and demotes the old sale', async () => {
    const { first, id, finish } = await saving();
    first.unmount();
    const second = mount();
    await settle();
    act(() => { expect(second.result.current.addCustomLine({ name: 'Mug', priceMinor: 300 })).toHaveProperty('id'); });
    const cart = second.result.current.order;
    await finish(false);
    await waitFor(() => expect(second.result.current.demoted).toEqual([{ id, reason: 'not-restored' }]));
    expect(second.result.current.order).toEqual(cart);
    expect(await db.pos_orders.find().exec()).toHaveLength(0);
  });

  it('R7 a change of open session while waiting demotes the sale for the other session', async () => {
    const { first, id, finish } = await saving();
    first.unmount();
    const second = mount();
    await settle();
    await db.register_sessions.insert({ id: 's2', register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
    second.rerender({ session: { id: 's2', sessions: db.register_sessions } });
    await settle();
    await finish(false);
    await waitFor(() => expect(second.result.current.demoted).toEqual([{ id, reason: 'other-session' }]));
    expect(second.result.current.order.lineItems).toHaveLength(0);
    expect(second.result.current.restored).toBeNull();
    expect(await db.pos_orders.find().exec()).toHaveLength(0);
  });

  it('R8 a waiting till that unmounts leaves the draft unchanged for a third till', async () => {
    const { first, id, finish } = await saving();
    first.unmount();
    const before = await revision(id);
    const second = mount();
    await settle();
    second.unmount();
    await finish(false);
    await settle();
    expect(await revision(id)).toBe(before);
    const third = mount();
    await restored(third);
    expect(third.result.current.order).toMatchObject({ id, paidMinor: 1000 });
    expect(await db.pos_orders.find().exec()).toHaveLength(0);
  });

  it('R9 the same till retries its timed-out save with the same order id', async () => {
    await stored(1000, true);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const save = vi.fn(async (sold: PosOrder) => { await db.pos_orders.insert(sold); }).mockImplementationOnce(() => waiting);
    const till = mount({ onSaleCompleted: save, saveTimeoutMs: 20 });
    await restored(till);
    await act(async () => { await till.result.current.complete(); });
    expect(till.result.current.error).toContain('the save took too long');
    await act(async () => { await till.result.current.complete(); });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0].id).toBe(save.mock.calls[0][0].id);
    await act(async () => { release(); await waiting; });
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('R10 a mounted till cannot resume a sale another mounted till is saving', async () => {
    const { first, id, finish } = await saving();
    const before = await revision(id);
    const second = mount();
    await settle();
    await act(async () => { expect(await second.result.current.resume(id)).toBe(PARKED_SALE_SAVING); });
    expect(second.result.current.error).toBe(PARKED_SALE_SAVING);
    expect(await revision(id)).toBe(before);
    expect(first.result.current.saving).toBe(true);
    await finish(true);
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('R11 a refused order cannot reopen while the unmounted till saves its replacement', async () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 1000, takenAt: at, sessionId });
    const refused: PosOrder = { ...finalizeOrder(builder.getSnapshot()), syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'x' } };
    await db.pos_orders.insert(refused);
    const deps = { orders: db.pos_orders, drafts: db.pos_drafts, sessions: db.register_sessions, taxContext };
    const id = await reopenRefusedOrder(refused.id, deps);
    const { first, finish } = await saving(id);
    first.unmount();
    await expect(reopenRefusedOrder(id, deps)).rejects.toMatchObject({ reason: 'open_in_cart' });
    await finish(true);
    expect(await db.pos_orders.find().exec()).toHaveLength(2);
  });

  it('R12 a save the first till gave up waiting for is still waited for after that till has gone', async () => {
    const id = await stored(1000, true);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const first = mount({ saveTimeoutMs: 20, onSaleCompleted: async sold => { await waiting; await db.pos_orders.insert(sold); } });
    await restored(first);
    await act(async () => { await first.result.current.complete(); });
    expect(first.result.current.error).toContain('the save took too long');
    first.unmount();
    const second = mount();
    await settle();
    expect(second.result.current.order.lineItems).toHaveLength(0);
    await act(async () => { release(); });
    await settle();
    expect(second.result.current.order.lineItems).toHaveLength(0);
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  });

  it('R13 of two mounted tills holding one sale only the first to press saves it', async () => {
    const id = await stored(1000, true);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const first = mount({ onSaleCompleted: async sold => { await waiting; await db.pos_orders.insert(sold); } });
    await restored(first);
    await settle();
    const save = vi.fn(async (sold: PosOrder) => { await db.pos_orders.insert(sold); });
    const second = mount({ onSaleCompleted: save });
    await settle();
    // Resuming it is refused while the first till counts it, so its count is taken away for that one step.
    const held = mountedSales.get(id)!;
    mountedSales.delete(id);
    await act(async () => { expect(await second.result.current.resume(id)).toBeNull(); });
    mountedSales.set(id, (mountedSales.get(id) ?? 0) + held);
    expect(second.result.current.order.id).toBe(id);
    let running!: Promise<void>;
    act(() => { running = first.result.current.complete(); });
    await settle();
    await act(async () => { await second.result.current.complete(); });
    expect(second.result.current.error).toBe(SALE_SAVING);
    await act(async () => { release(); await running; });
    await act(async () => { await second.result.current.complete(); });
    expect(save).not.toHaveBeenCalled();
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('R14 checks s1 again when its wait ended in s2 and the save then fails back in s1', async () => {
    const id = await stored(1000, true);
    let fail!: (error: Error) => void;
    const saving = new Promise<void>((_, reject) => { fail = reject; });
    registerCompletion(id, {}, saving);
    const till = mount({ saveTimeoutMs: 1000 });
    await settle();
    // While s2's orders are loading it cannot start a restore check of its own.
    till.rerender({ session: { id: 's2', sessions: db.register_sessions }, orders: null });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1100)); });
    till.rerender({});
    await settle();
    await act(async () => { fail(new Error('save failed')); await Promise.allSettled([saving]); });
    await restored(till);
    expect(till.result.current.order).toMatchObject({ id, paidMinor: 1000 });
    expect(till.result.current.demoted).toEqual([]);
  });
});
