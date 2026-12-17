import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import type { LogEntry } from '../logging';
import { liveRecord, orderDraftSchema, parkedOrderSummaries$ } from '../order/order-drafts';
import { registerFactsLogger } from '../register/facts';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };

describe('useSale live autosave', () => {
  let db: RxDatabase;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `autosave${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  });
  afterEach(async () => {
    registerFactsLogger.removeSink('autosave-test');
    cleanup();
    await db.remove();
  });

  function renderSale(overrides: Partial<Parameters<typeof useSale>[1]> = {}) {
    const { result } = renderHook(() => useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier@store.test',
      capabilities: { orderCreate: 12 }, session: { id: 's1', sessions: {} as RegisterSessionCollection },
      drafts: db.pos_drafts, ...overrides,
    }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
    act(() => { expect(result.current.addCustomLine({ name: 'Item', priceMinor: 1000, taxStatus: 'none' })).toHaveProperty('id'); });
    return result;
  }
  function takeCash(result: ReturnType<typeof renderSale>, amountMinor = 500) {
    act(() => { result.current.startTender('cash'); });
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor })).toEqual(expect.any(String)); });
  }
  const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); }); };
  const summaries = () => firstValueFrom(parkedOrderSummaries$(db.pos_drafts));

  it('A1: saves a taken cash leg under the sale id without listing it as parked', async () => {
    const result = renderSale();
    takeCash(result);
    await waitFor(async () => {
      const data = (await db.pos_drafts.findOne(result.current.order.id).exec())?.toJSON().data;
      expect(liveRecord(data)).toEqual({ sessionId: 's1', registerId: 'register-1', at: expect.any(String) });
      expect(JSON.parse(data).payments).toEqual(result.current.order.payments);
    });
    expect(await summaries()).toEqual([]);
  });

  it('A2: does not save a cart without a leg', async () => {
    renderSale();
    await flush();
    expect(await db.pos_drafts.find().exec()).toEqual([]);
  });

  it('A3: autosave false leaves a paid leg only on the sale', async () => {
    const result = renderSale({ autosave: false });
    takeCash(result);
    await flush();
    expect(await db.pos_drafts.find().exec()).toEqual([]);
  });

  it('A4: does not save without a session or pin', async () => {
    takeCash(renderSale({ session: undefined }));
    await flush();
    expect(await db.pos_drafts.find().exec()).toEqual([]);
  });

  it('A5: park waits for a live write and leaves the parked sale listed', async () => {
    const result = renderSale();
    const id = result.current.order.id;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const upsert = db.pos_drafts.upsert.bind(db.pos_drafts);
    const writes = vi.spyOn(db.pos_drafts, 'upsert').mockImplementationOnce(async (draft) => {
      await gate;
      return upsert(draft);
    });
    takeCash(result);
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
    act(() => { result.current.cancelTender(); });
    await act(async () => {
      const parking = result.current.park();
      release();
      expect(await parking).toBeNull();
    });
    await flush();
    const docs = await db.pos_drafts.find().exec();
    expect(docs).toHaveLength(1);
    const doc = docs[0].toJSON();
    expect(doc.id).toBe(id);
    expect(JSON.parse(doc.data).parkedBy).toBe('cashier@store.test');
    expect(liveRecord(doc.data)).toBeUndefined();
    expect(await summaries()).toMatchObject([{ id }]);
  });

  it('A6: removing the last pending manual leg clears the live draft', async () => {
    const result = renderSale();
    let leg!: string | null;
    act(() => { leg = result.current.addTender({ method: 'external', status: 'pending', captureMode: 'manual', amountMinor: 500 }); });
    const draft = () => db.pos_drafts.findOne(result.current.order.id).exec();
    await waitFor(async () => expect(liveRecord((await draft())?.toJSON().data)).toBeDefined());
    act(() => { result.current.removeTender(leg!); });
    await flush();
    await waitFor(async () => expect(await draft()).toBeNull());
  });

  it('A7: rejected writes log once for the sale and do not block another cash leg', async () => {
    const entries: LogEntry[] = [];
    registerFactsLogger.addSink({ id: 'autosave-test', levels: ['warn'], write: (entry) => entries.push(entry) });
    const upsert = vi.fn().mockRejectedValue(new Error('disk full'));
    const drafts = new Proxy(db.pos_drafts, { get: (target, key) => key === 'upsert' ? upsert : Reflect.get(target, key) });
    const result = renderSale({ drafts });
    takeCash(result);
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toEqual(expect.any(String)); });
    await flush();
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
    expect(await db.pos_drafts.find().exec()).toEqual([]);
    expect(entries.map((entry) => entry.data?.context).filter((context) => (context as { type: string }).type === 'register.sale-autosave-failed'))
      .toMatchObject([{ orderId: result.current.order.id }]);
  });

  it('A8: registerView includes saleId in the cart but not on the receipt', async () => {
    const result = renderSale({ onSaleCompleted: async () => {} });
    expect(result.current.registerView().saleId).toBe(result.current.order.id);
    takeCash(result, 1000);
    await act(async () => { await result.current.complete(); });
    expect(result.current.stage.kind).toBe('receipt');
    expect(result.current.registerView()).not.toHaveProperty('saleId');
  });

  it('A10: saves a queued cash leg while completion is pending', async () => {
    const result = renderSale({ onSaleCompleted: () => new Promise<void>(() => {}) });
    takeCash(result, 1000);
    act(() => { void result.current.complete(); });
    await waitFor(async () => {
      const data = (await db.pos_drafts.findOne(result.current.order.id).exec())?.toJSON().data;
      expect(liveRecord(data)).toBeDefined();
      expect(JSON.parse(data).payments).toEqual(result.current.order.payments);
    });
  });

  it('A11: saves the final cash leg when completion starts in the same act', async () => {
    const result = renderSale({ onSaleCompleted: () => new Promise<void>(() => {}) });
    act(() => { result.current.startTender('cash'); });
    act(() => {
      result.current.addTender({ method: 'cash', amountMinor: 1000 });
      void result.current.complete();
    });
    await waitFor(async () => {
      const data = (await db.pos_drafts.findOne(result.current.order.id).exec())?.toJSON().data;
      expect(liveRecord(data)).toBeDefined();
      expect(JSON.parse(data).payments).toEqual(result.current.order.payments);
    });
    expect(result.current.saving).toBe(true);
  });
});
