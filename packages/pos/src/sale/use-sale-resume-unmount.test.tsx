import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase, type RxDocument } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { orderDraftSchema } from '../order';
import { TaxProvider } from '../tax';
import { taxProviderProps } from '../store-settings';
import { catalogueEntries } from './catalogue';
import { SALE_SAVING, useSale } from './use-sale';

const traits = medusaConnector.traits.product;
const entries = catalogueEntries([{
  id: 'shirt', title: 'Shirt', status: 'published', variants: [
    { id: 'blue', title: 'Blue', sku: 'BLUE', prices: [{ amount: 12.5, currency_code: 'eur' }] },
    { id: 'red', title: 'Red', sku: 'RED', prices: [{ amount: 10, currency_code: 'eur' }] },
  ],
}], traits);
const pricing: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000 } };
const closed = 'The sale screen closed while the sale was being resumed; resume it again';
const base = { pricesIncludeTax: false, getTaxRatePpm: () => 100000 };
const picked = { pricesIncludeTax: false, getTaxRatePpm: () => 200000 };
const location = { taxBasedOn: 'base', location: { country: '', state: '', city: '', postcode: '' }, addressUsed: 'base' } as const;
const taxContextFor = (customer: unknown) => ({ taxContext: customer ? picked : base, location });

describe('useSale resume draft ownership', () => {
  let db: RxDatabase;

  beforeEach(async () => {
    db = await createRxDatabase({
      name: `salepark${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
      multiInstance: false,
    });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  });

  afterEach(async () => {
    cleanup();
    await db.remove();
  });

  function renderSale(overrides: Partial<Parameters<typeof useSale>[1]> = {}) {
    function Wrapper({ children }: { children: ReactNode }) {
      return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
    }
    return renderHook(() => useSale(pricing, {
      registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 2 },
      drafts: db.pos_drafts, ...overrides,
    }), { wrapper: Wrapper });
  }

  async function parkLines(result: { current: ReturnType<typeof useSale> }, cash = false) {
    act(() => {
      result.current.add(entries[0], traits);
      result.current.add(entries[1], traits);
    });
    if (cash) act(() => {
      expect(result.current.addTender({ method: 'cash', amountMinor: result.current.order.totalMinor })).not.toBeNull();
    });
    const sale = result.current.order;
    expect(sale.lineItems).toHaveLength(2);
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    return sale;
  }

  function gate() {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    return { wait, release };
  }

  function wrapRead(wait?: Promise<void>, onDoc?: (doc: RxDocument) => void) {
    const findOne = db.pos_drafts.findOne.bind(db.pos_drafts);
    vi.spyOn(db.pos_drafts, 'findOne').mockImplementationOnce(((id: string) => {
      const query = findOne(id);
      const exec = query.exec;
      query.exec = (async () => {
        query.exec = exec;
        if (wait) await wait;
        const doc = await query.exec();
        if (doc) onDoc?.(doc);
        return doc;
      }) as typeof query.exec;
      return query;
    }) as typeof findOne);
  }

  function spyRemove(doc: RxDocument) {
    Object.defineProperty(doc, 'remove', { configurable: true, writable: true, value: doc.remove });
    return vi.spyOn(doc, 'remove');
  }

  it('U1 leaves the original draft untouched when unmounted during the read', async () => {
    const { result, unmount } = renderSale();
    const { id } = await parkLines(result);
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const read = gate();
    let remove!: ReturnType<typeof spyRemove>;
    wrapRead(read.wait, (doc) => { remove = spyRemove(doc); });
    const upsert = vi.spyOn(db.pos_drafts, 'upsert');
    let resuming!: Promise<string | null>;
    act(() => { resuming = result.current.resume(id); });
    unmount();
    read.release();
    await expect(resuming).resolves.toBe(closed);
    expect(remove).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
    expect((await db.pos_drafts.findOne(id).exec())?.toJSON()).toEqual(before);
  });

  it('U2 holds before removing and puts the draft back if unmounted during removal', async () => {
    const { result, unmount } = renderSale();
    const { id, lineItems } = await parkLines(result);
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const entered = gate(), remove = gate();
    wrapRead(undefined, (doc) => {
      const realRemove = doc.remove.bind(doc);
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        return realRemove();
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    expect(result.current.order.id).toBe(id);
    unmount();
    remove.release();
    await expect(resuming).resolves.toBe(closed);
    expect((await db.pos_drafts.findOne(id).exec())?.toJSON()).toMatchObject({ id, data: before.data });
    const next = renderSale();
    await act(async () => { expect(await next.result.current.resume(id)).toBeNull(); });
    expect(next.result.current.order.lineItems).toEqual(lineItems);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  });

  it('U3 releases the sale after a failed remove so the same draft can resume', async () => {
    const { result } = renderSale();
    const { id, lineItems } = await parkLines(result);
    const disk = new Error('disk');
    let restore!: () => void;
    wrapRead(undefined, (doc) => {
      const spy = spyRemove(doc).mockRejectedValue(disk);
      restore = () => spy.mockRestore();
    });
    await act(async () => { await expect(result.current.resume(id)).rejects.toBe(disk); });
    expect(result.current.order.lineItems).toEqual([]);
    expect(result.current.order.id).not.toBe(id);
    expect(await db.pos_drafts.findOne(id).exec()).not.toBeNull();
    restore();
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expect(result.current.order.lineItems).toEqual(lineItems);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  });

  it('U4 resumes the parked lines and full cash payment and removes the draft', async () => {
    const { result } = renderSale();
    const { id, lineItems, payments } = await parkLines(result, true);
    expect(payments).toHaveLength(1);
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expect(result.current.order.id).toBe(id);
    expect(result.current.order.lineItems).toMatchObject(lineItems.map(({ id, variantId, quantity, unitPriceMinor }) => ({ id, variantId, quantity, unitPriceMinor })));
    expect(result.current.order.payments).toEqual(payments);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  });

  it('U5 refuses a changed cart and leaves the parked draft untouched', async () => {
    const { result } = renderSale();
    const { id } = await parkLines(result);
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const read = gate();
    wrapRead(read.wait);
    const upsert = vi.spyOn(db.pos_drafts, 'upsert');
    let resuming!: Promise<string | null>;
    act(() => { resuming = result.current.resume(id); });
    act(() => result.current.add(entries[1], traits));
    await act(async () => {
      read.release();
      expect(await resuming).toBe('The sale changed while it was being resumed; resume it again');
    });
    expect(upsert).not.toHaveBeenCalled();
    expect((await db.pos_drafts.findOne(id).exec())?.toJSON()).toEqual(before);
  });

  it('U6 a failed remove parks the payment taken during removal and clears the cart', async () => {
    const { result } = renderSale();
    const { id, lineItems } = await parkLines(result);
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    const saved = JSON.parse((await db.pos_drafts.findOne(id).exec()).toJSON().data);
    expect(saved.lineItems).toEqual(lineItems);
    expect(saved.payments).toEqual([expect.objectContaining({ method: 'cash', amountMinor: 500 })]);
  });

  it('U7 puts the lines and new payment back when unmounted during a successful remove', async () => {
    const { result, unmount } = renderSale();
    const { id, lineItems } = await parkLines(result);
    const entered = gate(), remove = gate();
    wrapRead(undefined, (doc) => {
      const realRemove = doc.remove.bind(doc);
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        return realRemove();
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
    unmount();
    remove.release();
    await expect(resuming).resolves.toBe(closed);
    const saved = JSON.parse((await db.pos_drafts.findOne(id).exec()).toJSON().data);
    expect(saved.lineItems).toEqual(lineItems);
    expect(saved.payments).toEqual([expect.objectContaining({ method: 'cash', amountMinor: 500 })]);
  });

  it('U8 saves the new payment when unmounted during a failed remove', async () => {
    const { result, unmount } = renderSale();
    const { id } = await parkLines(result);
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
    unmount();
    remove.release();
    await expect(resuming).rejects.toBe(disk);
    const saved = JSON.parse((await db.pos_drafts.findOne(id).exec()).toJSON().data);
    expect(saved.payments).toEqual([expect.objectContaining({ method: 'cash', amountMinor: 500 })]);
  });

  it('U9 leaves a replacement sale and the original draft alone after a failed remove', async () => {
    const { result } = renderSale();
    const { id } = await parkLines(result);
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    act(() => { result.current.newSale(); result.current.add(entries[1], traits); });
    const replacement = result.current.order;
    expect(replacement.id).not.toBe(id);
    expect(replacement.lineItems).toHaveLength(1);
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order).toEqual(replacement);
    const stored = (await db.pos_drafts.findOne(id).exec()).toJSON();
    expect(stored).toEqual(before);
    expect(JSON.parse(stored.data).payments).toEqual([]);
  });

  it('U10 puts the exact stored draft back when unmounted without changing the held sale', async () => {
    const { result, unmount } = renderSale();
    const { id } = await parkLines(result);
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const entered = gate(), remove = gate();
    wrapRead(undefined, (doc) => {
      const realRemove = doc.remove.bind(doc);
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        return realRemove();
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    unmount();
    remove.release();
    await expect(resuming).resolves.toBe(closed);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('X1 parks the retaxed lines, customer and cash when unmounted during a successful remove', async () => {
    const { result, unmount } = renderSale({ taxContextFor });
    const { id } = await parkLines(result);
    const entered = gate(), remove = gate();
    wrapRead(undefined, (doc) => {
      const realRemove = doc.remove.bind(doc);
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        return realRemove();
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    const before = result.current.order.totalMinor;
    act(() => result.current.setCustomer({ id: 'c1', name: 'Alice' }));
    expect(result.current.order.totalMinor).toBeGreaterThan(before);
    const { lineItems } = result.current.order;
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
    unmount();
    remove.release();
    await expect(resuming).resolves.toBe(closed);
    const saved = JSON.parse((await db.pos_drafts.findOne(id).exec()).toJSON().data);
    expect(saved.payments).toEqual([expect.objectContaining({ method: 'cash', amountMinor: 500 })]);
    expect(saved.customer).toMatchObject({ id: 'c1' });
    expect(saved.lineItems).toEqual(lineItems);
  });

  it('X3 keeps the live cash and reports the remove error if parking also fails', async () => {
    const { result } = renderSale();
    const { id, lineItems } = await parkLines(result);
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('write failed'));
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(upsert).toHaveBeenCalledOnce();
    expect(result.current.order.id).toBe(id);
    expect(result.current.order.lineItems).toEqual(lineItems);
    expect(result.current.order.payments).toEqual([expect.objectContaining({ method: 'cash', amountMinor: 500 })]);
  });

  it('X4 parks the retaxed customer and cash and clears the cart after a failed remove', async () => {
    const { result } = renderSale({ taxContextFor });
    const { id } = await parkLines(result);
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    const before = result.current.order.totalMinor;
    act(() => result.current.setCustomer({ id: 'c1', name: 'Alice' }));
    expect(result.current.order.totalMinor).toBeGreaterThan(before);
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    const saved = JSON.parse((await db.pos_drafts.findOne(id).exec()).toJSON().data);
    expect(saved.customer).toMatchObject({ id: 'c1' });
    expect(saved.payments).toEqual([expect.objectContaining({ method: 'cash', amountMinor: 500 })]);
  });

  it('X5 puts the original draft back after the held sale is edited, replaced and unmounted', async () => {
    const { result, unmount } = renderSale();
    const { id } = await parkLines(result);
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON().data;
    const entered = gate(), remove = gate();
    wrapRead(undefined, (doc) => {
      const realRemove = doc.remove.bind(doc);
      spyRemove(doc).mockImplementation(async () => {
        entered.release();
        await remove.wait;
        return realRemove();
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    act(() => result.current.add(entries[0], traits));
    act(() => { result.current.newSale(); result.current.add(entries[1], traits); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toHaveLength(1);
    unmount();
    remove.release();
    await expect(resuming).resolves.toBe(closed);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON().data).toBe(before);
  });

  it('Y1 preserves the parked cash and same-id store order when the earlier remove fails', async () => {
    const { result } = renderSale();
    const parked = await parkLines(result, true);
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc).mockImplementationOnce(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(parked.id); await entered.wait; });
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    const storeOrder = { id: '41', revision: '1' };
    act(() => { expect(result.current.openStoreOrder({ ...parked, payments: [], storeOrder })).toBeNull(); });
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    const saved = JSON.parse((await db.pos_drafts.findOne(parked.id).exec()).toJSON().data);
    expect(saved.payments).toEqual(parked.payments);
    expect(result.current.order).toMatchObject({ id: parked.id, payments: [], storeOrder });
  });

  it('Y2 keeps the second same-id resume live when the first remove fails', async () => {
    const { result } = renderSale();
    const { id, lineItems, payments } = await parkLines(result, true);
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc).mockImplementationOnce(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let first!: Promise<string | null>;
    await act(async () => { first = result.current.resume(id); await entered.wait; });
    const restoredLines = result.current.order.lineItems;
    expect(restoredLines).toMatchObject(lineItems.map(({ id, variantId, quantity, unitPriceMinor }) => ({ id, variantId, quantity, unitPriceMinor })));
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    remove.release();
    await act(async () => { await expect(first).rejects.toBe(disk); });
    expect(result.current.order.id).toBe(id);
    expect(result.current.order.lineItems).toEqual(restoredLines);
    expect(result.current.order.payments).toEqual(payments);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  });

  it('Z1 keeps the held cash leg on disk and clears the cart after a refused reset and failed remove', async () => {
    const { result } = renderSale();
    const { id } = await parkLines(result);
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc).mockImplementationOnce(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
    await act(async () => {
      const completing = result.current.complete();
      result.current.newSale();
      await completing;
    });
    expect(result.current.error).toBe(SALE_SAVING);
    expect(result.current.order.id).toBe(id);
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order.lineItems).toEqual([]);
    const saved = JSON.parse((await db.pos_drafts.findOne(id).exec()).toJSON().data);
    expect(saved.payments).toEqual([expect.objectContaining({ method: 'cash', amountMinor: 500 })]);
  });
});
