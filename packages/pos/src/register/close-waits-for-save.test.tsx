// #3490 item 1: a till that has left the screen can still be saving its sale. The register must not be counted or closed
// meanwhile, or the order lands after the closure and is missing from that report's sales.
import { useRef, type ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings as PricingSettings } from '@tallyui/core';
import { useSale } from '../sale';
import { SAVE_TIMEOUT_MS } from '../sale/use-sale';
import { TaxProvider } from '../tax';
import { taxProviderProps } from '../store-settings';
import { orderDraftSchema } from '../order/order-drafts';
import { addPosOrderCollection, type PosOrder } from '../pos-order';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import type { CashMovementCollection, ClosureCollection, RegisterSessionCollection } from './session-store';
import { RegisterSaleSavingError, useRegisterSession } from './use-register-session';

const pricing: PricingSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000 } };
const cashierRef = 'cashier@store.test';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection; closures: ClosureCollection;
  pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection;
}>;
/** Ends every save a test left hanging, so none outlives its test. */
let release: (() => void)[] = [];

beforeEach(async () => {
  const created: RxDatabase = await createRxDatabase({
    name: `cws${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
    multiInstance: false,
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(),
    cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema },
    order_drafts: { schema: orderDraftSchema },
  });
  await addPosOrderCollection(created);
  db = created as unknown as typeof db;
  await ensureRegister(db.register_sessions, 'web');
});
afterEach(async () => {
  vi.restoreAllMocks();
  release.forEach(end => end());
  release = [];
  cleanup();
  await db.remove();
});

const settle = (ms = 40) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const wrapper = ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;

/** A register screen and the till beside it, wired as an app does. */
function mount(onSaleCompleted: (order: PosOrder) => Promise<void>, { registerId = 'register-1', saveTimeoutMs = 20_000, isStored }:
  { registerId?: string; saveTimeoutMs?: number; isStored?: (order: PosOrder) => Promise<boolean> } = {}) {
  const view = renderHook(() => {
    const saleRef = useRef<ReturnType<typeof useSale> | null>(null);
    const register = useRegisterSession({
      sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
      register: db.register_sessions, storeKey: 'store', registerId, enabled: true, actor: { id: cashierRef, name: 'Cashier' },
      timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: db.order_drafts,
      liveSale: () => saleRef.current?.registerView() ?? { takenLegs: [], saving: false },
    });
    const sale = useSale(pricing, { registerId, cashierRef, capabilities: { orderCreate: 12 }, drafts: db.order_drafts, saveTimeoutMs,
      onSaleCompleted, isStored, hungSaveCheckMs: 20, session: register.saleSession });
    saleRef.current = sale;
    return { register, sale };
  }, { wrapper });
  const now = () => view.result.current;
  return { now, unmount: view.unmount };
}
type Till = ReturnType<typeof mount>;

async function open(till: Till) {
  await act(async () => { await till.now().register.actions.openSession({ expectedFloatMinor: null, countedFloatMinor: 1000 }); });
  await waitFor(() => expect(till.now().register.saleSession).toBeDefined());
  return till.now().register.saleSession!.id;
}
/** Takes 10.00 cash and presses Complete; the sale is left while its save runs. */
async function completeAndLeave(till: Till) {
  act(() => { till.now().sale.addCustomLine({ name: 'Item', priceMinor: 1000, taxStatus: 'none' }); });
  act(() => { till.now().sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  act(() => { void till.now().sale.complete(); });
  await settle();
  till.unmount();
}
const close = (till: Till, cash: number) => till.now().register.actions.closeSession({ counted: { cash } });
const refuses = (till: Till) => act(async () => {
  await expect(till.now().register.actions.startCounting()).rejects.toBeInstanceOf(RegisterSaleSavingError);
  await expect(till.now().register.actions.startCounting()).rejects.toThrow('press Continue or retry it first');
  await expect(close(till, 2000)).rejects.toBeInstanceOf(RegisterSaleSavingError);
});
const cashSales = (closure: Awaited<ReturnType<typeof close>>) =>
  (closure.breakdowns.payment_methods as Record<string, { sales_minor: number }> | undefined)?.cash?.sales_minor;

/** A save that stores the order only when told to. */
function heldSave() {
  let end!: () => void;
  const gate = new Promise<void>(resolve => { end = resolve; });
  release.push(end);
  const save = vi.fn(async (order: PosOrder) => { await gate; await db.pos_orders.insert(order); });
  return { save, end };
}

async function reopened(save: (order: PosOrder) => Promise<void>, saveTimeoutMs?: number) {
  const first = mount(save, { saveTimeoutMs });
  const sessionId = await open(first);
  await completeAndLeave(first);
  const next = mount(save, { saveTimeoutMs });
  await waitFor(() => expect(next.now().register.saleSession?.id).toBe(sessionId));
  return { next, sessionId };
}

describe('the register waits for a sale that is still being saved after its screen was left (#3490)', () => {
  it('CW1 counting and closing refuse while the save runs, and the closure counts the sale once it has landed', async () => {
    const { save, end } = heldSave();
    const { next, sessionId } = await reopened(save);
    expect(save).toHaveBeenCalledTimes(1);
    await refuses(next);
    expect(await db.closures.find().exec()).toHaveLength(0);
    expect((await db.register_sessions.findOne(sessionId).exec())!.status).toBe('open');
    end();
    await settle();
    let closure!: Awaited<ReturnType<typeof close>>;
    await act(async () => { closure = await close(next, 2000); });
    expect(closure.till_expected.cash).toBe(2000);
    expect(cashSales(closure)).toBe(1000);
  });

  it('CW2 a save that never ends holds the register only as long as its till waits for it', async () => {
    const { save } = heldSave();
    const { next } = await reopened(save, 1500);
    await refuses(next);
    await settle(1600); // the first till's own limit for this save is over
    let closure!: Awaited<ReturnType<typeof close>>;
    await act(async () => { closure = await close(next, 2000); });
    expect(closure.till_expected.cash).toBe(2000);
  });

  it('CW9 a till with a limit that never ends holds the register for the normal limit', async () => {
    const { save } = heldSave();
    const { next } = await reopened(save, Infinity);
    await refuses(next);
    const now = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => now() + SAVE_TIMEOUT_MS);
    let closure!: Awaited<ReturnType<typeof close>>;
    await act(async () => { closure = await close(next, 2000); });
    expect(closure.till_expected.cash).toBe(2000);
  });

  it('CW3 a close in the same step as Complete refuses, before the order has even been built', async () => {
    const { save, end } = heldSave();
    const till = mount(save), beside = mount(save);
    await open(till);
    await waitFor(() => expect(beside.now().register.saleSession).toBeDefined());
    act(() => { till.now().sale.addCustomLine({ name: 'Item', priceMinor: 1000, taxStatus: 'none' }); });
    act(() => { till.now().sale.addTender({ method: 'cash', amountMinor: 1000 }); });
    await act(async () => {
      void till.now().sale.complete();
      expect(save).not.toHaveBeenCalled();
      await expect(close(beside, 2000)).rejects.toBeInstanceOf(RegisterSaleSavingError);
    });
    end();
    await settle();
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
    expect(await db.closures.find().exec()).toHaveLength(0);
  });

  it('CW4 the limit runs from each attempt: a second Complete holds the register again', async () => {
    const { save } = heldSave();
    const till = mount(save, { saveTimeoutMs: 700 }), beside = mount(save);
    await open(till);
    await waitFor(() => expect(beside.now().register.saleSession).toBeDefined());
    act(() => { till.now().sale.addCustomLine({ name: 'Item', priceMinor: 1000, taxStatus: 'none' }); });
    act(() => { till.now().sale.addTender({ method: 'cash', amountMinor: 1000 }); });
    act(() => { void till.now().sale.complete(); });
    await settle(900);
    act(() => { void till.now().sale.complete(); });
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    await refuses(beside);
  });

  it('CW5 a save that failed after its screen was left does not hold the register', async () => {
    let fail!: () => void;
    const { next } = await reopened(() => new Promise<void>((_resolve, reject) => { fail = () => reject(new Error('disk full')); }));
    await refuses(next);
    fail();
    await settle();
    let closure!: Awaited<ReturnType<typeof close>>;
    await act(async () => { closure = await close(next, 2000); });
    expect(closure.till_expected.cash).toBe(2000);
  });

  it('CW6 a sale still saving in another register\'s session does not hold this one', async () => {
    const { save } = heldSave();
    const other = mount(save, { registerId: 'register-2' });
    await open(other);
    await completeAndLeave(other);
    expect(save).toHaveBeenCalledTimes(1);
    const till = mount(save);
    await open(till);
    let closure!: Awaited<ReturnType<typeof close>>;
    await act(async () => { closure = await close(till, 1000); });
    expect(closure.till_expected.cash).toBe(1000);
  });

  it('CW7 a save that starts late holds the register for its own full limit, as its till waits that long', async () => {
    const { save } = heldSave();
    const till = mount(save, { saveTimeoutMs: 1500 });
    const sessionId = await open(till);
    const storage = db.register_sessions.storageInstance, read = storage.findDocumentsById.bind(storage);
    let slow = true;
    vi.spyOn(storage, 'findDocumentsById').mockImplementation(async (ids, deleted) => {
      if (slow && ids.includes(sessionId)) {
        slow = false; // the read that stamps the order with its session
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      return read(ids, deleted);
    });
    await completeAndLeave(till);
    expect(slow).toBe(false);
    expect(save).not.toHaveBeenCalled();
    const next = mount(save, { saveTimeoutMs: 1500 });
    await waitFor(() => expect(next.now().register.saleSession?.id).toBe(sessionId));
    await settle(1700); // 1500 ms after the press are over, 1500 ms after the save began are not
    expect(save).toHaveBeenCalledTimes(1);
    await refuses(next);
    await settle(1000);
    let closure!: Awaited<ReturnType<typeof close>>;
    await act(async () => { closure = await close(next, 2000); });
    expect(closure.till_expected.cash).toBe(2000);
  });

  it('CW8 Continue after a save that hangs with its order already stored frees the register at once', async () => {
    const never = new Promise<void>(() => {});
    const till = mount(async (order) => { await db.pos_orders.insert(order); await never; },
      { isStored: async order => !!(await db.pos_orders.findOne(order.id).exec()) });
    await open(till);
    act(() => { till.now().sale.addCustomLine({ name: 'Item', priceMinor: 1000, taxStatus: 'none' }); });
    act(() => { till.now().sale.addTender({ method: 'cash', amountMinor: 1000 }); });
    act(() => { void till.now().sale.complete(); });
    await waitFor(() => expect(till.now().sale.canContinue).toBe(true));
    await refuses(till); // the cashier has not gone on yet
    act(() => { till.now().sale.continueSale(); });
    let closure!: Awaited<ReturnType<typeof close>>;
    await act(async () => { closure = await close(till, 2000); });
    expect(closure.till_expected.cash).toBe(2000);
    expect(cashSales(closure)).toBe(1000);
  });
});
