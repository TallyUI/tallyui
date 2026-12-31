import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase, type RxDocument } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf, type StoreSettings } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { createSimulatedDriver } from '../payment-driver';
import { createTaxContext, TaxProvider } from '../tax';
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

  async function parkLines(result: { current: ReturnType<typeof useSale> }, cash: boolean | number = false) {
    act(() => {
      result.current.add(entries[0], traits);
      result.current.add(entries[1], traits);
    });
    if (cash) act(() => {
      expect(result.current.addTender({ method: 'cash', amountMinor: typeof cash === 'number' ? cash : result.current.order.totalMinor })).not.toBeNull();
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

  /** How a resume takes the parked copy: without money it is removed, with money it is marked as open (#3606). */
  type Taking = 'remove' | 'patch';
  function spyRemove(doc: RxDocument, taking: Taking = 'remove') {
    const target = doc as unknown as Record<Taking, (...args: unknown[]) => Promise<unknown>>;
    Object.defineProperty(target, taking, { configurable: true, writable: true, value: target[taking] });
    return vi.spyOn(target, taking);
  }

  async function holdRemove(result: { current: ReturnType<typeof useSale> }, id: string, failure?: Error, taking: Taking = 'remove') {
    const entered = gate(), remove = gate();
    wrapRead(undefined, (doc) => {
      const real = (doc[taking] as (...args: unknown[]) => Promise<unknown>).bind(doc);
      spyRemove(doc, taking).mockImplementationOnce(async (...args) => {
        entered.release(); await remove.wait;
        if (failure) throw failure;
        return real(...args);
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(id); await entered.wait; });
    return { resuming, release: remove.release };
  }

  it.each(['default customer', 'taxContextFor'])('I1: an idle reset for %s waits until the resume ends', async (change) => {
    const taxProps = taxProviderProps(pricing), taxContext = createTaxContext(taxProps);
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.setNote('Collect at the counter');
    const order = builder.getSnapshot();
    await writeOrderDraft(db.pos_drafts, order, undefined, { parkedBy: 'cashier@store.test' });
    const { result, rerender } = renderHook((overrides: Partial<Parameters<typeof useSale>[1]>) => useSale(pricing, {
      registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 2 },
      drafts: db.pos_drafts, ...overrides,
    }), { initialProps: {}, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProps}>{children}</TaxProvider> });
    const move = await holdRemove(result, order.id);
    try {
      act(() => rerender(change === 'default customer'
        ? { defaultCustomer: { id: 'c-default', name: 'Walk-in', email: 'walkin@store.test' } }
        : { taxContextFor: () => ({ taxContext, location }) }));
      expect(result.current.order.id).toBe(order.id);
      expect(result.current.order.note).toBe(order.note);
      if (change === 'default customer') expect(result.current.order.customer).toBeNull();
    } finally {
      await act(async () => { move.release(); expect(await move.resuming).toBeNull(); });
    }
    expect(result.current.order.id).not.toBe(order.id);
    expect(result.current.order.note).toBe(change === 'default customer' ? '' : order.note); // new tax settings keep it (#3614)
    if (change === 'default customer') expect(result.current.order.customer?.id).toBe('c-default');
    expect(await db.pos_drafts.findOne(order.id).exec()).toBeNull();
  });

  it('Z2 refuses completion before a failed write can leave a paid draft', async () => {
    const onSaleCompleted = vi.fn(), disk = new Error('disk');
    const { result } = renderSale({ onSaleCompleted });
    const { id, payments } = await parkLines(result, true);
    const move = await holdRemove(result, id, disk, 'patch');
    await act(async () => { await result.current.complete(); });
    try {
      expect(result.current.error).toBe(SALE_SAVING);
      expect(onSaleCompleted).not.toHaveBeenCalled();
      expect(result.current.stage.kind).not.toBe('receipt');
    } finally {
      move.release(); await act(async () => { await expect(move.resuming).rejects.toBe(disk); });
    }
    expect(JSON.parse((await db.pos_drafts.findOne(id).exec()).toJSON().data).payments).toEqual(payments);
    expect(onSaleCompleted).not.toHaveBeenCalled();
  });

  it('P1 refuses a second cash leg and park before unmount while the copy is marked', async () => {
    const { result, unmount } = renderSale();
    const { id, payments } = await parkLines(result, 200);
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const move = await holdRemove(result, id, undefined, 'patch');
    try {
      act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
      expect(result.current.error).toBe(SALE_SAVING);
      expect(result.current.order.payments).toEqual(payments);
      await act(async () => { expect(await result.current.park()).toBe(SALE_SAVING); });
    } finally {
      unmount(); move.release(); await expect(move.resuming).resolves.toBe(closed);
    }
    expect((await db.pos_drafts.find().exec()).map((doc: RxDocument) => doc.toJSON())).toEqual([before]);
  });

  it('M1 refuses every changing action without changing the order or its parked draft', async () => {
    const { result } = renderSale({ capabilities: { orderCreate: 14, taxExempt: true, coupons: true },
      discountCodes: { supports: () => true, find: async code => ({ found: code }), check: () => null, apply: vi.fn() } });
    const charge = { name: 'Handling', amountMinor: 100 };
    act(() => {
      result.current.add(entries[0], traits);
      result.current.addFee(charge); result.current.addShipping(charge);
      result.current.setCustomer({ id: 'c1', name: 'Alice' });
      expect(result.current.applyDiscount(null, { type: 'fixed', value: 10 })).toBeNull();
    });
    const parked = await parkLines(result), { id } = parked;
    const line = parked.lineItems[0].id;
    const partial = { chargedMinor: 40, status: 'captured' as const, providerRefs: {} };
    const pending = { method: 'external', captureMode: 'server', amountMinor: 50, status: 'pending' } as const;
    let card!: string, part!: string, cash!: string, failed!: string;
    act(() => {
      result.current.add(entries[1], traits);
      failed = result.current.addTender({ method: 'external', status: 'pending', amountMinor: 50 })!;
      expect(result.current.setTenderStatus(failed, 'failed')).toBe(true);
      card = result.current.addTender(pending)!; part = result.current.addTender(pending)!;
      expect(result.current.markPartialTender(part, partial)).toBe(true);
      cash = result.current.addTender({ method: 'cash', amountMinor: 100 })!;
    });
    const paid = result.current.order.id;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    const fee = parked.fees![0].id, shipping = parked.shipping![0].id;
    const driver = createSimulatedDriver(), terminal = { driver, method: paymentMethodOf('external'), transport: 'network' as const };
    type Sale = ReturnType<typeof useSale>;
    const actions: [keyof Sale, (sale: Sale) => unknown, unknown, string?][] = [
      ['add', sale => sale.add(entries[0], traits), SALE_SAVING],
      ['setQuantity', sale => sale.setQuantity(line, 2), SALE_SAVING],
      ['splitLine', sale => sale.splitLine(line), SALE_SAVING],
      ['addFee', sale => sale.addFee(charge), SALE_SAVING],
      ['updateFee', sale => sale.updateFee(fee, { amountMinor: 200 }), SALE_SAVING],
      ['removeFee', sale => sale.removeFee(fee), SALE_SAVING],
      ['addShipping', sale => sale.addShipping(charge), SALE_SAVING],
      ['updateShipping', sale => sale.updateShipping(shipping, { amountMinor: 200 }), SALE_SAVING],
      ['removeShipping', sale => sale.removeShipping(shipping), SALE_SAVING],
      ['addCustomLine', sale => sale.addCustomLine({ name: 'Service', priceMinor: 200 }), SALE_SAVING],
      ['setUnitPrice', sale => sale.setUnitPrice(line, 900), SALE_SAVING],
      ['updateLine', sale => sale.updateLine(line, { name: 'Red shirt' }), SALE_SAVING],
      ['remove', sale => sale.remove(line), undefined],
      ['restore', sale => {
        const removal = sale.removal('line', line)!;
        return sale.restore({ ...removal, id: 'removed', item: { ...removal.item, id: 'removed' } });
      }, SALE_SAVING],
      ['applyDiscount', sale => sale.applyDiscount(line, { type: 'fixed', value: 50 }), SALE_SAVING],
      ['removeDiscount', sale => sale.removeDiscount(parked.discounts[0].id), undefined],
      ['applyCoupon', sale => sale.applyCoupon('SAVE'), SALE_SAVING],
      ['applyCouponDetailed', sale => sale.applyCouponDetailed('SAVE'), { refusal: SALE_SAVING }],
      ['removeCoupon', sale => sale.removeCoupon('SAVE'), SALE_SAVING],
      ['repriceCoupons', sale => sale.repriceCoupons(), SALE_SAVING],
      ['setNote', sale => sale.setNote('Pickup'), undefined],
      ['setCustomer', sale => sale.setCustomer(null), undefined],
      ['setAddresses', sale => sale.setAddresses(undefined, undefined), false],
      ['setTaxIds', sale => sale.setTaxIds([]), false],
      ['setTaxExempt', sale => sale.setTaxExempt(true), false],
      ['setTaxExemptReason', sale => sale.setTaxExemptReason(null), false],
      ['setMeta', sale => sale.setMeta('pickup', 'yes'), false],
      ['startTender', sale => sale.startTender('cash'), undefined],
      ['setTender', sale => sale.setTender(null), undefined],
      ['addTender', sale => sale.addTender({ method: 'cash', amountMinor: 500 }), null],
      ['markPartialTender', sale => sale.markPartialTender(card, partial), false, paid],
      ['resolvePartialTender', sale => sale.resolvePartialTender(part, 'refunded'), false, paid],
      ['resolvePartialLeg', sale => sale.resolvePartialLeg({ action: 'void', legId: part, driver }), { outcome: 'refused', reason: SALE_SAVING }, paid],
      ['collectTerminalLeg', sale => sale.collectTerminalLeg({ ...terminal, amountMinor: 500 }), expect.objectContaining({ outcome: 'refused' })],
      ['settleTerminalLeg', sale => sale.settleTerminalLeg({ ...terminal, legId: card }), expect.objectContaining({ failureReason: 'saving' }), paid],
      ['setTenderStatus', sale => sale.setTenderStatus(card, 'captured'), false, paid],
      ['setTenderIntent', sale => sale.setTenderIntent(card, 'pi_1'), false, paid],
      ['barTenderCapture', sale => sale.barTenderCapture(card), false, paid],
      ['noteTenderTaken', sale => sale.noteTenderTaken('missing'), false, paid],
      ['voidTender', sale => sale.voidTender(cash), false, paid],
      ['releaseUncheckedLeg', sale => sale.releaseUncheckedLeg(card, { noChargeFound: true }), false, paid],
      ['cancelReopenedHold', sale => sale.cancelReopenedHold({ legId: card, driver }), { outcome: 'refused', error: SALE_SAVING }, paid],
      ['releaseReopenedHold', sale => sale.releaseReopenedHold({ legId: card }), { outcome: 'refused', error: SALE_SAVING }, paid],
      ['removeTender', sale => sale.removeTender(failed), undefined, paid],
      ['cancelTender', sale => sale.cancelTender(), undefined],
      ['complete', sale => sale.complete(), undefined],
      ['newSale', sale => sale.newSale(), SALE_SAVING],
      ['continueSale', sale => sale.continueSale(), undefined],
      ['park', sale => sale.park(), SALE_SAVING],
      ['resume', sale => sale.resume(id), SALE_SAVING],
      ['switchSale', sale => sale.switchSale(null), SALE_SAVING],
      ['openStoreOrder', sale => sale.openStoreOrder({ ...parked, storeOrder: { id: '41', revision: '1' } }), SALE_SAVING],
      ['closeSale', sale => sale.closeSale(), SALE_SAVING],
      ['discardAndPayBack', sale => sale.discardAndPayBack(), SALE_SAVING],
    ];
    for (const [name, call, refusal, draftId = id] of actions) {
      const before = (await db.pos_drafts.findOne(draftId).exec()).toJSON();
      const disk = new Error('disk'), move = await holdRemove(result, draftId, disk, draftId === paid ? 'patch' : 'remove'), held = result.current.order;
      try {
        let value: unknown;
        await act(async () => { value = await call(result.current); });
        expect(value, name).toEqual(refusal);
        if (refusal === undefined || refusal === null || (refusal === false && !['markPartialTender', 'setTenderIntent', 'barTenderCapture', 'noteTenderTaken'].includes(name))) {
          expect(result.current.error, name).toBe(SALE_SAVING);
        }
        expect(result.current.order, name).toBe(held);
        expect((await db.pos_drafts.findOne(draftId).exec()).toJSON(), name).toEqual(before);
      } finally {
        move.release(); await act(async () => { await expect(move.resuming).rejects.toBe(disk); });
      }
    }
  });

  it('M2 refuses completion, reset and a cart edit while writing a parked draft', async () => {
    const onSaleCompleted = vi.fn(), { result } = renderSale({ onSaleCompleted });
    act(() => { result.current.add(entries[0], traits); });
    const held = result.current.order, entered = gate(), write = gate();
    const upsert = db.pos_drafts.upsert.bind(db.pos_drafts);
    vi.spyOn(db.pos_drafts, 'upsert').mockImplementationOnce(async draft => {
      entered.release(); await write.wait; return upsert(draft);
    });
    let parking!: Promise<string | null>;
    await act(async () => { parking = result.current.park(); await entered.wait; });
    await act(async () => { await result.current.complete(); });
    expect(result.current.error).toBe(SALE_SAVING);
    expect(onSaleCompleted).not.toHaveBeenCalled();
    act(() => result.current.newSale());
    expect(result.current.error).toBe(SALE_SAVING);
    act(() => { expect(result.current.add(entries[1], traits)).toBe(SALE_SAVING); });
    expect(result.current.order).toBe(held);
    write.release();
    await act(async () => { expect(await parking).toBeNull(); });
    expect(JSON.parse((await db.pos_drafts.findOne(held.id).exec()).toJSON().data).lineItems).toEqual(held.lineItems);
  });

  it.each(['L1 park write', 'L2 resume remove', 'L3 switchSale inner resume'])('%s rejection releases the lock', async scenario => {
    const { result } = renderSale(), disk = new Error('disk');
    if (scenario.startsWith('L1')) {
      act(() => { result.current.add(entries[0], traits); });
      vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(disk);
      await act(async () => { await expect(result.current.park()).rejects.toBe(disk); });
    } else {
      const { id } = await parkLines(result);
      wrapRead(undefined, doc => { spyRemove(doc).mockRejectedValueOnce(disk); });
      await act(async () => { await expect(scenario.startsWith('L2') ? result.current.resume(id) : result.current.switchSale(id)).rejects.toBe(disk); });
    }
    expect(result.current.registerView().saving).toBe(false);
    act(() => { expect(result.current.add(entries[1], traits)).toEqual({ lineId: expect.any(String) }); });
    await act(async () => { expect(await result.current.park()).toBeNull(); });
  });

  it('S1 switches from a live sale to a parked draft and keeps its copy, for it holds money', async () => {
    const { result } = renderSale();
    const parked = await parkLines(result, true);
    act(() => { result.current.add(entries[1], traits); });
    const previous = result.current.order;
    await act(async () => { expect(await result.current.switchSale(parked.id)).toBeNull(); });
    expect(result.current.order.id).toBe(parked.id);
    expect(result.current.order.payments).toEqual(parked.payments);
    expect(result.current.order.lineItems).toEqual(parked.lineItems.map(({ taxFromClass: _frozenRate, ...line }) => line));
    expect(JSON.parse((await db.pos_drafts.findOne(parked.id).exec()).toJSON().data)).toMatchObject({ id: parked.id, payments: [{ id: parked.payments[0].id }], open: { at: expect.any(String) } }); // it holds money (#3606)
    expect(JSON.parse((await db.pos_drafts.findOne(previous.id).exec()).toJSON().data).lineItems).toEqual(previous.lineItems);
  });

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

  it('U4 resumes the parked lines and full cash payment and keeps the draft, marked as open', async () => {
    const { result } = renderSale();
    const { id, lineItems, payments } = await parkLines(result, true);
    expect(payments).toHaveLength(1);
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expect(result.current.order.id).toBe(id);
    expect(result.current.order.lineItems).toMatchObject(lineItems.map(({ id, variantId, quantity, unitPriceMinor }) => ({ id, variantId, quantity, unitPriceMinor })));
    expect(result.current.order.payments).toEqual(payments);
    expect(JSON.parse((await db.pos_drafts.findOne(id).exec()).toJSON().data)).toMatchObject({ id: id, payments: [{ id: payments[0].id }], open: { at: expect.any(String) } }); // it holds money (#3606)
  });

  it('U5 refuses the cart edit during the read and resumes the original draft', async () => {
    const { result } = renderSale();
    const { id } = await parkLines(result);
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const read = gate();
    wrapRead(read.wait);
    const upsert = vi.spyOn(db.pos_drafts, 'upsert');
    let resuming!: Promise<string | null>;
    act(() => { resuming = result.current.resume(id); });
    const held = result.current.order;
    act(() => { expect(result.current.add(entries[1], traits)).toBe(SALE_SAVING); });
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    await act(async () => {
      read.release();
      expect(await resuming).toBeNull();
    });
    expect(upsert).not.toHaveBeenCalled();
    expect(result.current.order.id).toBe(id);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  });

  it('U6 refuses cash and clears the held sale after a failed remove', async () => {
    const { result } = renderSale();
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
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const held = result.current.order;
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
    expect(result.current.error).toBe(SALE_SAVING);
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('U7 restores the original lines without the refused payment after unmount', async () => {
    const { result, unmount } = renderSale();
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
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const held = result.current.order;
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
    expect(result.current.error).toBe(SALE_SAVING);
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    unmount();
    remove.release();
    await expect(resuming).resolves.toBe(closed);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('U8 keeps the original draft after refused cash, unmount and a failed remove', async () => {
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
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const held = result.current.order;
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
    expect(result.current.error).toBe(SALE_SAVING);
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    unmount();
    remove.release();
    await expect(resuming).rejects.toBe(disk);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('U9 refuses a replacement sale before a failed remove', async () => {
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
    const held = result.current.order;
    act(() => result.current.newSale());
    expect(result.current.error).toBe(SALE_SAVING);
    act(() => { expect(result.current.add(entries[1], traits)).toBe(SALE_SAVING); });
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('U10 restores the exact draft after a refused reset and unmount', async () => {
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
    const held = result.current.order;
    act(() => result.current.newSale());
    expect(result.current.error).toBe(SALE_SAVING);
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    unmount();
    remove.release();
    await expect(resuming).resolves.toBe(closed);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('X1 refuses a retax and cash before unmount during a successful remove', async () => {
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
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const held = result.current.order;
    act(() => result.current.setCustomer({ id: 'c1', name: 'Alice' }));
    expect(result.current.error).toBe(SALE_SAVING);
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
    expect(result.current.error).toBe(SALE_SAVING);
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    unmount();
    remove.release();
    await expect(resuming).resolves.toBe(closed);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('X3 refuses cash and reports the remove error without writing another draft', async () => {
    const { result } = renderSale();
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
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const held = result.current.order;
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
    expect(result.current.error).toBe(SALE_SAVING);
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('write failed'));
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    expect(upsert).not.toHaveBeenCalled();
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('X4 refuses the customer and cash before a failed remove', async () => {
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
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const held = result.current.order;
    act(() => result.current.setCustomer({ id: 'c1', name: 'Alice' }));
    expect(result.current.error).toBe(SALE_SAVING);
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
    expect(result.current.error).toBe(SALE_SAVING);
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('X5 refuses edits and replacement before restoring the original draft on unmount', async () => {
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
    const held = result.current.order;
    act(() => { expect(result.current.add(entries[0], traits)).toBe(SALE_SAVING); });
    act(() => result.current.newSale());
    expect(result.current.error).toBe(SALE_SAVING);
    act(() => { expect(result.current.add(entries[1], traits)).toBe(SALE_SAVING); });
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    unmount();
    remove.release();
    await expect(resuming).resolves.toBe(closed);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('Y1 refuses park and a same-id store order before a failed write', async () => {
    const { result } = renderSale();
    const parked = await parkLines(result, true);
    const { id } = parked;
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc, 'patch').mockImplementationOnce(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let resuming!: Promise<string | null>;
    await act(async () => { resuming = result.current.resume(parked.id); await entered.wait; });
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const held = result.current.order;
    await act(async () => { expect(await result.current.park()).toBe(SALE_SAVING); });
    act(() => { expect(result.current.openStoreOrder({ ...parked, payments: [], storeOrder: { id: '41', revision: '1' } })).toBe(SALE_SAVING); });
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('Y2 refuses park and a second same-id resume before a failed write', async () => {
    const { result } = renderSale();
    const { id } = await parkLines(result, true);
    const entered = gate(), remove = gate();
    const disk = new Error('disk');
    wrapRead(undefined, (doc) => {
      spyRemove(doc, 'patch').mockImplementationOnce(async () => {
        entered.release();
        await remove.wait;
        throw disk;
      });
    });
    let first!: Promise<string | null>;
    await act(async () => { first = result.current.resume(id); await entered.wait; });
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const held = result.current.order;
    await act(async () => { expect(await result.current.park()).toBe(SALE_SAVING); });
    await act(async () => { expect(await result.current.resume(id)).toBe(SALE_SAVING); });
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    remove.release();
    await act(async () => { await expect(first).rejects.toBe(disk); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('Z1 refuses cash, completion and reset before a failed remove', async () => {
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
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const held = result.current.order;
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
    expect(result.current.error).toBe(SALE_SAVING);
    await act(async () => { await result.current.complete(); });
    expect(result.current.error).toBe(SALE_SAVING);
    act(() => result.current.newSale());
    expect(result.current.error).toBe(SALE_SAVING);
    expect(result.current.order).toBe(held);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
    remove.release();
    await act(async () => { await expect(resuming).rejects.toBe(disk); });
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });
});
