import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import type { LogEntry } from '../logging';
import { createOrderBuilder, type Payment } from '../order';
import { liveRecord, orderDraftSchema, parkedOrderSummaries$, writeOrderDraft } from '../order/order-drafts';
import { finalizeOrder, posOrderCollection } from '../pos-order';
import { registerFactsLogger } from '../register/facts';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const session = { id: 's1', sessions: {} as RegisterSessionCollection };
const capabilities = { orderCreate: 12 };
const early = '2026-12-17T10:00:00.000Z', late = '2026-12-17T11:00:00.000Z';
const cash = { method: 'cash', status: 'captured', amountMinor: 1000 } as const;
type Options = Partial<Parameters<typeof useSale>[1]>;

describe('useSale live restore', () => {
  let db: RxDatabase;
  const entries: LogEntry[] = [];
  beforeEach(async () => {
    db = await createRxDatabase({ name: `liverestore${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
    entries.length = 0;
    registerFactsLogger.addSink({ id: 'live-restore-test', levels: ['info'], write: (entry) => entries.push(entry) });
  });
  afterEach(async () => {
    registerFactsLogger.removeSink('live-restore-test');
    cleanup();
    await db.remove();
  });
  function renderSale(initialProps: Options = {}) {
    return renderHook((overrides: Options) => useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier@store.test',
      capabilities, session, drafts: db.pos_drafts, orders: db.pos_orders, ...overrides,
    }), { initialProps, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
  }
  async function seed(sessionId = 's1', registerId = 'register-1', at = early, legs: Omit<Payment, 'id'>[] = [cash]) {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 1000, currency: 'EUR' } });
    const order = { ...builder.getSnapshot(), payments: legs.map((leg, index) => ({ ...leg, sessionId, id: `leg-${index}`, takenAt: at })) };
    await writeOrderDraft(db.pos_drafts, order, undefined, { live: { sessionId, registerId, at } });
    return order;
  }
  const data = async (id: string) => (await db.pos_drafts.findOne(id).exec())?.toJSON().data;
  const summaries = () => firstValueFrom(parkedOrderSummaries$(db.pos_drafts));
  const expectFact = (orderId: string, outcome: string) => {
    expect(entries.map(entry => entry.data?.context).filter(context => (context as { type: string }).type === 'register.sale-restored'))
      .toEqual([{ type: 'register.sale-restored', sessionId: 's1', registerId: 'register-1', orderId, outcome }]);
  };
  async function expectDemoted(id: string, sessionId: string) {
    const unfinished = { sessionId, at: expect.any(String) };
    await waitFor(async () => {
      const saved = JSON.parse(await data(id));
      expect(saved).not.toHaveProperty('live');
      expect(saved.unfinished).toEqual(unfinished);
    });
    expect(await summaries()).toMatchObject([{ id, unfinished }]);
  }

  it('S1: resumes cash in the cart, writes it live again and records one restoration', async () => {
    const order = await seed();
    const { result } = renderSale();
    await waitFor(() => expect(result.current.restored).toEqual({ at: expect.any(String) }));
    expect(result.current.stage.kind).toBe('cart');
    expect(result.current.order).toMatchObject({ id: order.id, payments: order.payments });
    await waitFor(async () => {
      const live = liveRecord(await data(order.id));
      expect(live).toMatchObject({ sessionId: 's1', registerId: 'register-1', at: expect.any(String) });
      expect(live?.at).not.toBe(early);
    });
    expect(await summaries()).toEqual([]);
    expectFact(order.id, 'restored');
  });

  it('S2: deletes the live draft of a stored order instead of restoring it', async () => {
    const order = await seed();
    const stored = finalizeOrder({ ...order, paidMinor: 1000, balanceDueMinor: 0 }, { capabilities });
    await db.pos_orders.insert({ ...stored, id: order.id });
    const { result } = renderSale();
    await waitFor(async () => expect(await data(order.id)).toBeUndefined());
    expect(result.current.order.id).not.toBe(order.id);
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [] });
    expect(result.current.restored).toBeNull();
    expectFact(order.id, 'stored');
  });

  it.each([
    ['S3: other session', 's0', 'register-1', cash],
    ['S4: other register', 's1', 'register-2', cash],
    ['S5: server capture', 's1', 'register-1', { ...cash, method: 'card', captureMode: 'server', paymentIntentId: 'intent-1' }],
  ] as const)('%s becomes an unfinished parked sale', async (_label, sessionId, registerId, leg) => {
    const order = await seed(sessionId, registerId, early, [leg]);
    const { result } = renderSale();
    await expectDemoted(order.id, sessionId);
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [] });
    expect(result.current.restored).toBeNull();
    expectFact(order.id, 'unfinished');
  });

  it.each([['S6: autosave disabled', { autosave: false }], ['S7: orders absent', { orders: undefined }]] as const)(
    '%s leaves the live draft untouched', async (_label, overrides) => {
      const order = await seed();
      const before = await data(order.id);
      const { result } = renderSale(overrides);
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      expect(await data(order.id)).toBe(before);
      expect(liveRecord(before)).toBeDefined();
      expect(result.current.order).toMatchObject({ lineItems: [], payments: [] });
      expect(result.current.restored).toBeNull();
    });

  it('S8: restores the newest till draft and demotes the older one', async () => {
    const older = await seed();
    const newer = await seed('s1', 'register-1', late);
    const { result } = renderSale();
    await expectDemoted(older.id, 's1');
    await waitFor(() => expect(result.current.order.id).toBe(newer.id));
    expect(result.current.restored).not.toBeNull();
  });

  it('S9: preserves pending manual and voided cash legs', async () => {
    const order = await seed('s1', 'register-1', early, [
      { ...cash, method: 'external', status: 'pending', captureMode: 'manual' }, { ...cash, status: 'voided' },
    ]);
    const { result } = renderSale();
    await waitFor(() => expect(result.current.order.id).toBe(order.id));
    expect(result.current.order.payments).toMatchObject(order.payments);
  });

  it('S10: demotes instead of resuming over an existing cart line', async () => {
    const order = await seed();
    const { result, rerender } = renderSale({ session: undefined });
    act(() => { result.current.addCustomLine({ name: 'Already here', priceMinor: 200, taxStatus: 'none' }); });
    const cart = result.current.order;
    expect(cart.lineItems).toMatchObject([{ name: 'Already here' }]);
    rerender({ session });
    const resume = vi.spyOn(result.current, 'resume');
    await expectDemoted(order.id, 's1');
    expect(resume).not.toHaveBeenCalled();
    expect(result.current.order).toEqual(cart);
    expect(result.current.restored).toBeNull();
  });

  it.each(['dismiss', 'new sale'] as const)('S11: %s clears the restored marker', async (action) => {
    const order = await seed('s1', 'register-1', early, [action === 'dismiss' ? cash : { ...cash, status: 'voided' }]);
    const { result } = renderSale();
    await waitFor(() => expect(result.current.restored).not.toBeNull());
    act(() => {
      if (action === 'dismiss') result.current.dismissRestored();
      else expect(result.current.newSale()).toBeUndefined();
    });
    expect(result.current.order.id === order.id).toBe(action === 'dismiss');
    expect(result.current.restored).toBeNull();
  });

  it('S12: leaves a mounted sale and its live cash draft untouched', async () => {
    const first = renderSale().result;
    act(() => { first.current.addCustomLine({ name: 'Item', priceMinor: 1000, taxStatus: 'none' }); });
    act(() => { first.current.startTender('cash'); });
    act(() => { expect(first.current.addTender({ method: 'cash', amountMinor: 500 })).toEqual(expect.any(String)); });
    const { id, payments } = first.current.order;
    await waitFor(async () => expect(liveRecord(await data(id))).toBeDefined());

    const second = renderSale().result;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(second.current.restored).toBeNull();
    expect(second.current.order.id).not.toBe(id);
    expect(first.current.order.id).toBe(id);
    expect(first.current.order.payments).toEqual(payments);
    const saved = await data(id);
    expect(liveRecord(saved)).toBeDefined();
    expect(JSON.parse(saved)).not.toHaveProperty('unfinished');
    expect(entries.map(entry => entry.data?.context)).not.toContainEqual(expect.objectContaining({ type: 'register.sale-restored' }));
  });

  it('S13: restores a live draft again after its holder unmounts', async () => {
    const { id } = await seed();
    const first = renderSale();
    await waitFor(() => expect(first.result.current.restored).not.toBeNull());
    await waitFor(async () => {
      const live = liveRecord(await data(id));
      expect(live).toBeDefined();
      expect(live?.at).not.toBe(early);
    });
    expectFact(id, 'restored');
    first.unmount();

    const second = renderSale().result;
    await waitFor(() => expect(second.current.restored).not.toBeNull());
    expect(second.current.order.id).toBe(id);
    const fact = { type: 'register.sale-restored', sessionId: 's1', registerId: 'register-1', orderId: id, outcome: 'restored' };
    expect(entries.map(entry => entry.data?.context).filter(context => (context as { type: string }).type === fact.type)).toEqual([fact, fact]);
  });
});
