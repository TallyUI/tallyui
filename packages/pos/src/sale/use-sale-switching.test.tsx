import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { orderDraftSchema } from '../order';
import { TaxProvider } from '../tax';
import { taxProviderProps } from '../store-settings';
import { catalogueEntries } from './catalogue';
import { SALE_IN_TENDER, SALE_SAVING, useSale } from './use-sale';

const traits = medusaConnector.traits.product;
const entries = catalogueEntries([{
  id: 'shirt', title: 'Shirt', status: 'published', variants: [
    { id: 'blue', title: 'Blue', sku: 'BLUE', prices: [{ amount: 12.5, currency_code: 'eur' }] },
    { id: 'red', title: 'Red', sku: 'RED', prices: [{ amount: 10, currency_code: 'eur' }] },
  ],
}], traits);
const pricing: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 250000 } };

type Result = { current: ReturnType<typeof useSale> };

/** Runs of equal values collapsed: [false, false, true, true, false] -> [false, true, false]. */
function runs(values: boolean[]): boolean[] {
  return values.filter((value, i) => i === 0 || value !== values[i - 1]);
}

// #2036: `switching` is reactive. renderHook's result.current changes only on a re-render, so a true read there
// proves the hook re-rendered with it.
describe('useSale switching (#2036)', () => {
  let db: RxDatabase;
  let seen: boolean[];

  beforeEach(async () => {
    db = await createRxDatabase({
      name: `saleswitching${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
      multiInstance: false,
    });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
    seen = [];
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await db.remove();
  });

  function renderSale(overrides: Partial<Parameters<typeof useSale>[1]> = {}) {
    function Wrapper({ children }: { children: ReactNode }) {
      return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
    }
    return renderHook(() => {
      const sale = useSale(pricing, {
        registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 2 },
        drafts: db.pos_drafts, ...overrides,
      });
      seen.push(sale.switching); // every render's value, in order
      return sale;
    }, { wrapper: Wrapper });
  }

  function addSaleLines(result: Result) {
    act(() => {
      result.current.add(entries[0], traits);
      result.current.add(entries[1], traits);
    });
  }

  /** Holds every drafts upsert until the returned release is called. */
  function gateUpsert(): () => void {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const upsert = db.pos_drafts.upsert.bind(db.pos_drafts);
    vi.spyOn(db.pos_drafts, 'upsert').mockImplementation(async (draft) => {
      await gate;
      return upsert(draft);
    });
    return release;
  }

  /** Holds each drafts findOne(id).exec() until release(id) is called. */
  function gateFindOne(): (id: string) => void {
    const releases = new Map<string, () => void>();
    const gates = new Map<string, Promise<void>>();
    const gateFor = (id: string) => {
      if (!gates.has(id)) gates.set(id, new Promise<void>((resolve) => { releases.set(id, resolve); }));
      return gates.get(id)!;
    };
    const findOne = db.pos_drafts.findOne.bind(db.pos_drafts);
    vi.spyOn(db.pos_drafts, 'findOne').mockImplementation(((id: string) => {
      const query = findOne(id);
      const exec = query.exec.bind(query);
      query.exec = (async () => {
        await gateFor(id);
        return exec();
      }) as typeof query.exec;
      return query;
    }) as typeof findOne);
    return (id) => { gateFor(id); releases.get(id)!(); };
  }

  /** Parks a sale with one line and returns its draft id; the cart is empty afterwards. */
  async function parkOne(result: Result, entry = entries[0]): Promise<string> {
    act(() => { result.current.add(entry, traits); });
    const id = result.current.order.id;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    return id;
  }

  it('W1: is true while park() is pending, with saving false, and false once parked', async () => {
    const release = gateUpsert();
    const { result } = renderSale();
    addSaleLines(result);
    expect(result.current.switching).toBe(false);
    let parking!: Promise<string | null>;
    act(() => { parking = result.current.park(); });
    expect(result.current.switching).toBe(true);
    expect(result.current.saving).toBe(false);
    await act(async () => {
      release();
      expect(await parking).toBeNull();
    });
    expect(result.current.switching).toBe(false);
    expect(result.current.saving).toBe(false);
    expect(runs(seen)).toEqual([false, true, false]);
  });

  it('W2: is true while resume() is pending and false once resumed', async () => {
    const { result } = renderSale();
    const draftId = await parkOne(result);
    const release = gateFindOne();
    seen = [];
    let resuming!: Promise<string | null>;
    act(() => { resuming = result.current.resume(draftId); });
    expect(result.current.switching).toBe(true);
    expect(result.current.saving).toBe(false);
    await act(async () => {
      release(draftId);
      expect(await resuming).toBeNull();
    });
    expect(result.current.order.id).toBe(draftId);
    expect(result.current.switching).toBe(false);
    expect(runs(seen)).toEqual([true, false]);
  });

  it('W3: stays true from the park through the inner resume of switchSale(), with no false between', async () => {
    const { result } = renderSale();
    const draftId = await parkOne(result, entries[1]);
    addSaleLines(result);
    const release = gateFindOne();
    seen = [];
    let switching!: Promise<string | null>;
    await act(async () => {
      switching = result.current.switchSale(draftId);
      // Let the park finish and the inner resume reach its gated findOne.
      await vi.waitFor(() => { expect(vi.mocked(db.pos_drafts.findOne)).toHaveBeenCalledWith(draftId); });
    });
    expect(result.current.switching).toBe(true);
    expect(result.current.order.lineItems).toEqual([]); // parked and reset: the inner resume is pending
    await act(async () => {
      release(draftId);
      expect(await switching).toBeNull();
    });
    expect(result.current.order.id).toBe(draftId);
    expect(result.current.switching).toBe(false);
    expect(runs(seen)).toEqual([true, false]); // one true run, from the park through the inner resume
  });

  it('W3b: a refused overlapping resume leaves switching true until the first ends', async () => {
    const { result } = renderSale();
    const first = await parkOne(result, entries[0]);
    const second = await parkOne(result, entries[1]);
    const held = result.current.order, before = (await db.pos_drafts.find().exec()).map(doc => doc.toJSON());
    const release = gateFindOne();
    seen = [];
    let a!: Promise<string | null>, b!: Promise<string | null>;
    act(() => { a = result.current.resume(first); b = result.current.resume(second); });
    expect(await b).toBe(SALE_SAVING);
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.find().exec()).map(doc => doc.toJSON())).toEqual(before);
    expect(result.current.switching).toBe(true);
    await act(async () => {
      release(first);
      expect(await a).toBeNull();
    });
    expect(result.current.order.id).toBe(first);
    expect(result.current.switching).toBe(false);
    expect(runs(seen)).toEqual([true, false]);
  });

  it.each([
    { name: 'resume of a missing draft', refusal: 'That parked sale is no longer there',
      run: async (result: Result) => result.current.resume('missing') },
    { name: 'park of an empty cart', refusal: 'There is nothing to park',
      run: async (result: Result) => result.current.park() },
    { name: 'switchSale in the tender stage', refusal: SALE_IN_TENDER,
      setup: (result: Result) => { addSaleLines(result); act(() => result.current.startTender('external')); },
      run: async (result: Result) => result.current.switchSale(null) },
  ])('W4: ends false after a refused $name', async ({ refusal, setup, run }) => {
    const { result } = renderSale();
    setup?.(result);
    await act(async () => { expect(await run(result)).toBe(refusal); });
    expect(result.current.switching).toBe(false);
    expect(seen.at(-1)).toBe(false);
  });

  it('W5: ends false after a throw (resume with no drafts option)', async () => {
    const { result } = renderSale({ drafts: undefined });
    await act(async () => {
      await expect(result.current.resume('any')).rejects.toThrow('useSale: resume() needs the drafts option');
    });
    expect(result.current.switching).toBe(false);
    expect(seen.at(-1)).toBe(false);
  });

  it('W6: never turns true for a park() refused with SALE_SAVING while a completion is pending', async () => {
    const completed = vi.fn().mockRejectedValueOnce(new Error('Storage full')).mockResolvedValue(undefined);
    const { result } = renderSale({ onSaleCompleted: completed });
    addSaleLines(result);
    act(() => result.current.startTender('external'));
    await act(async () => { await result.current.complete(); });
    expect(result.current.saving).toBe(true);
    await act(async () => { expect(await result.current.park()).toBe(SALE_SAVING); });
    expect(result.current.switching).toBe(false);
    expect(seen).not.toContain(true);
  });
});
