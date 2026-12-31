// #3396 causes 1, 2 and 4: an open sale is never lost, doubled or stored twice when one write fails or comes late.
import { Activity, type ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, PARKED_DISCARD_NEEDS_APPROVAL, useParkedSales, writeOrderDraft } from '../order';
import { posOrderCollection, uuidv7 } from '../pos-order';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { registerFactsLogger } from '../register/facts';
import { registerSessionCreator } from '../register/schemas';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { isLeft, lateTaken, lateTakenKey, leftSalesOf, markLeft, mountedSales, unmarkLeft } from './mounted-sales';
import { SALE_CARD_IN_PROGRESS, SALE_FINISHED_ELSEWHERE_IN_MOTION, SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_PAID, SALE_FINISHED_ELSEWHERE_READER, SALE_PARTLY_PAID, SALE_SAVING, useSale } from './use-sale';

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

function mount(options: Options = {}, wrap = (children: ReactNode) => children) {
  return renderHook(() => useSale(pricing, { registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 },
    session: { id: sessionId, sessions: db.register_sessions }, orders: db.pos_orders, drafts: db.pos_drafts,
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); }, ...options,
  }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{wrap(children)}</TaxProvider> });
}
/** A stored sale of 10.00 holding `held` in cash: parked, or left live by a till that went away. */
async function stored(held: number, live = false, reopened = false) {
  const b = createOrderBuilder({ currency: 'EUR', taxContext });
  b.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  if (held) b.addPayment({ id: uuidv7(), method: 'cash', amountMinor: held, takenAt: at, sessionId, ...(reopened ? { reopened: true } : {}) });
  await writeOrderDraft(db.pos_drafts, b.getSnapshot(), undefined, live ? { live: { sessionId, registerId, at } } : { parkedBy: 'first cashier' });
  return b.getSnapshot().id;
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
const drafts = async () => (await db.pos_drafts.find().exec()).map(doc => JSON.parse(doc.toJSON().data));
const restored = (till: ReturnType<typeof mount>) => waitFor(() => expect(till.result.current.restored).not.toBeNull());
/** Opens database `name`, on the same storage unless another is given; the next render hands its new collection objects to the till. */
async function openDatabase(name: string, storage = db.storage) {
  db = await createRxDatabase({ name, storage, multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
}
async function reopenDatabase() {
  const before = db.pos_drafts;
  await db.close();
  await openDatabase(db.name);
  expect(db.pos_drafts).not.toBe(before);
}
/** Holds the next draft write until `release()`. */
function holdWrite() {
  const upsert = db.pos_drafts.upsert.bind(db.pos_drafts);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writes = vi.spyOn(db.pos_drafts, 'upsert').mockImplementationOnce(async draft => { await gate; return upsert(draft); });
  return { writes, release };
}

describe('cause 1: a resumed sale is stored at every moment', () => {
  it.each([['L1 parked', false], ['L2 live', true]] as const)('K1 a %s sale whose next write fails is still stored', async (_, live) => {
    const id = await stored(400, live);
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    const till = mount();
    if (live) await restored(till);
    else await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await settle();
    expect(upsert).toHaveBeenCalled();
    till.unmount();
    await settle();
    upsert.mockRestore();
    const saved = await drafts();
    expect(saved).toMatchObject([{ id, live: { sessionId, registerId }, payments: [{ amountMinor: 400 }], balanceDueMinor: 600 }]);
    expect(saved[0]).not.toHaveProperty('parkedBy');
    expect(saved[0]).not.toHaveProperty('unfinished');
  });

  it('L3 keeps the lines of an unpaid sale with orders when later writes fail', async () => {
    const id = await stored(0);
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    const till = mount();
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    till.unmount();
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId }, lineItems: [{ name: 'Shirt', unitPriceMinor: 1000 }] }]);
  });

  it.each([['L4 a parked', false], ['L4b a live', true]] as const)('%s sale whose claim fails is left as it was, with an empty cart', async (_, live) => {
    const till = mount();
    await settle(); // the restore at startup has looked before the live one is there
    const id = await stored(400, live);
    const before = (await db.pos_drafts.findOne(id).exec()).toJSON();
    const disk = new Error('disk full');
    vi.spyOn(db.pos_drafts.storageInstance, 'bulkWrite').mockRejectedValueOnce(disk);
    await act(async () => { await expect(till.result.current.resume(id)).rejects.toBe(disk); });
    await settle();
    expect(till.result.current.order).toMatchObject({ lineItems: [], payments: [] });
    expect((await db.pos_drafts.findOne(id).exec()).toJSON()).toEqual(before);
  });

  it('L5 only one of two simultaneous resumes claims the parked revision', async () => {
    const id = await stored(400), tills = [mount(), mount()];
    await act(async () => {
      const results = await Promise.allSettled(tills.map(till => till.result.current.resume(id)));
      expect(results.filter(result => result.status === 'fulfilled' && result.value === null)).toHaveLength(1);
      expect(results.filter(result => result.status === 'rejected' || result.value === 'That parked sale is no longer there')).toHaveLength(1);
    });
    await settle();
    expect(tills.filter(till => till.result.current.order.id === id)).toHaveLength(1);
    expect(await drafts()).toMatchObject([{ id, live: { sessionId }, payments: [{ amountMinor: 400 }] }]);
  });

  it('L6 a second till cannot resume a mounted live sale', async () => {
    const id = await stored(400), first = mount(), second = mount();
    await act(async () => { expect(await first.result.current.resume(id)).toBeNull(); });
    await settle();
    const before = await drafts(), empty = second.result.current.order;
    expect(before).toMatchObject([{ id, live: { sessionId } }]);
    await act(async () => { expect(await second.result.current.resume(id)).toBe('That parked sale is no longer there'); });
    expect(second.result.current.order).toBe(empty);
    expect(await drafts()).toEqual(before);
  });

  it.each([
    ['L7 autosave off', 400, { autosave: false }, false],
    ['L9 no payments or orders', 0, { orders: undefined }, false],
    ['L10 reopened payments only', 400, {}, true],
  ] as const)('%s removes the parked copy on resume', async (_, held, options, reopened) => {
    const id = await stored(held, false, reopened), till = mount(options);
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await settle();
    expect(till.result.current.order).toMatchObject({ id, balanceDueMinor: 1000 - held });
    expect(await drafts()).toEqual([]);
  });

  it('L8 no session: a part-paid sale keeps its copy, marked as open, with what is left to pay (#3606)', async () => {
    const id = await stored(400), till = mount({ session: undefined });
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await settle();
    expect(till.result.current.order).toMatchObject({ id, balanceDueMinor: 600 });
    expect(await drafts()).toMatchObject([{ id, open: { at: expect.any(String) }, balanceDueMinor: 600, payments: [{ amountMinor: 400 }] }]);
  });

  it('L11 unmount during the claim restores the original parked form', async () => {
    const id = await stored(400), till = mount();
    const doc = await db.pos_drafts.findOne(id).exec(), patch = doc.patch.bind(doc);
    const before = doc.toJSON();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const hold = vi.fn(async (record: object) => { await gate; return patch(record); });
    Object.defineProperty(doc, 'patch', { configurable: true, value: hold });
    let resuming!: Promise<string | null>;
    act(() => { resuming = till.result.current.resume(id); });
    await waitFor(() => expect(hold).toHaveBeenCalledOnce());
    till.unmount();
    release();
    await expect(resuming).resolves.toContain('screen closed');
    const saved = (await db.pos_drafts.findOne(id).exec()).toJSON();
    expect(saved).toEqual(before);
    expect(JSON.parse(saved.data)).toMatchObject({ parkedBy: 'first cashier' });
    expect(JSON.parse(saved.data)).not.toHaveProperty('live');
  });

  it('L12 retries the latest state after cancellation without a further edit', async () => {
    const id = await stored(400, true), till = mount();
    await restored(till);
    await settle();
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    act(() => till.result.current.setNote('held'));
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    const [leg] = till.result.current.order.payments;
    act(() => { expect(till.result.current.voidTender(leg.id)).toBe(true); });
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(2));
    expect(await drafts()).toMatchObject([{ id, balanceDueMinor: 600 }]);
    upsert.mockRestore();
    await waitFor(async () => expect(await drafts()).toMatchObject([{ id, live: { sessionId }, note: 'held',
      payments: [{ id: leg.id, status: 'voided' }], balanceDueMinor: 1000 }]), { timeout: 4000 });
  }, 20_000);

  it('K2 L13 a cancelled payment does not come back as held when writes recover on unmount', async () => {
    const id = await stored(400, true);
    const till = mount();
    await restored(till);
    await settle();
    const [leg] = till.result.current.order.payments;
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    act(() => { till.result.current.voidTender(leg.id); });
    expect(till.result.current.order.payments).toMatchObject([{ status: 'voided' }]);
    await settle();
    expect(upsert).toHaveBeenCalled();
    upsert.mockRestore();
    till.unmount();
    await waitFor(async () => expect(await drafts()).toMatchObject([{ id, payments: [{ status: 'voided' }] }]));
    const again = mount();
    await waitFor(() => expect(again.result.current.order.id).toBe(id));
    expect(again.result.current.order).toMatchObject({ id, balanceDueMinor: 1000 });
  });

  it('L13 skips the final write when another mounted till holds this id', async () => {
    const id = await stored(400, true), first = mount();
    await restored(first);
    await settle();
    const second = mount({ autosave: false });
    act(() => { expect(second.result.current.openStoreOrder({ ...first.result.current.order, storeOrder: { id: '41', revision: '1' } })).toBeNull(); });
    expect(second.result.current.order.id).toBe(id);
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    act(() => { first.result.current.voidTender(first.result.current.order.payments[0].id); });
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    upsert.mockRestore();
    const writes = vi.spyOn(db.pos_drafts, 'upsert');
    first.unmount();
    await settle();
    expect(writes).not.toHaveBeenCalled();
    expect(await drafts()).toMatchObject([{ id, balanceDueMinor: 600 }]);
  });

  it('L14 newSale ends a failed write without bringing back the old sale', async () => {
    const id = await stored(0), till = mount();
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    upsert.mockRestore();
    const writes = vi.spyOn(db.pos_drafts, 'upsert');
    act(() => till.result.current.newSale());
    expect(till.result.current.order.id).not.toBe(id);
    const start = Date.now();
    await waitFor(() => expect(Date.now() - start).toBeGreaterThan(1200), { timeout: 4000 });
    expect(writes).not.toHaveBeenCalled();
    expect(await drafts()).toEqual([]);
  }, 20_000);

  it('L14b the retry of the sale before does not take the next sale\'s retry', async () => {
    const [first, second] = [await stored(0), await stored(400)], till = mount();
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    await act(async () => { expect(await till.result.current.resume(first)).toBeNull(); });
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    act(() => till.result.current.newSale());
    await act(async () => { expect(await till.result.current.resume(second)).toBeNull(); });
    await settle();
    const before = upsert.mock.calls.length;
    act(() => till.result.current.setNote('gift'));
    await waitFor(() => expect(upsert.mock.calls.length).toBeGreaterThan(before));
    await settle();
    upsert.mockRestore();
    await waitFor(async () => expect(await drafts()).toMatchObject([{ id: second, note: 'gift' }]), { timeout: 8000 });
  }, 20_000);

  it('L15 completion ends the failed write and leaves no draft', async () => {
    const id = await stored(1000), till = mount();
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    await act(async () => { await till.result.current.complete(); });
    expect(till.result.current.stage.kind).toBe('receipt');
    upsert.mockRestore();
    await waitFor(async () => expect(await drafts()).toEqual([]));
    till.unmount();
    await settle();
    expect(await drafts()).toEqual([]);
  });

  it('L16 parking after a failed write leaves one parked copy past the retry time', async () => {
    const id = await stored(400), till = mount();
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    upsert.mockRestore();
    await act(async () => { expect(await till.result.current.park()).toBeNull(); });
    const start = Date.now();
    await waitFor(() => expect(Date.now() - start).toBeGreaterThan(1200), { timeout: 4000 });
    const saved = await drafts();
    expect(saved).toMatchObject([{ id, parkedBy: 'cashier@store.test', payments: [{ amountMinor: 400 }] }]);
    expect(saved[0]).not.toHaveProperty('live');
  }, 20_000);

  it('L17 the claim stores the price and totals shown on resume', async () => {
    const id = await stored(0), till = mount({ currentPrice: () => 1250 });
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    const { totalMinor, lineItems } = till.result.current.order;
    expect(totalMinor).toBe(1250);
    const saved = (await db.pos_drafts.findOne(id).exec()).toJSON();
    expect(saved.total).toBe(totalMinor);
    expect(JSON.parse(saved.data)).toMatchObject({ live: { sessionId }, totalMinor, lineItems: [{ unitPriceMinor: lineItems[0].unitPriceMinor }] });
    till.unmount();
    await settle();
  });

  it('L18 a provider answer during the patch marks the stored payment taken', async () => {
    const b = createOrderBuilder({ currency: 'EUR', taxContext });
    b.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
    const leg = b.addPayment({ id: uuidv7(), method: 'external', methodId: 'card', captureMode: 'server', amountMinor: 400, status: 'pending', paymentIntentId: 'pi_1' });
    const id = await writeOrderDraft(db.pos_drafts, b.getSnapshot()), key = lateTakenKey(id, leg);
    const doc = await db.pos_drafts.findOne(id).exec(), patch = doc.patch.bind(doc);
    Object.defineProperty(doc, 'patch', { configurable: true, value: (record: object) => { lateTaken.add(key); return patch(record); } });
    const till = mount();
    vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    try {
      await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
      expect(await drafts()).toMatchObject([{ id, live: { sessionId }, payments: [{ id: leg, providerTaken: true }] }]);
    } finally {
      lateTaken.delete(key);
      till.unmount();
      await settle();
    }
  });
});

describe('cause 1: another till and the last write', () => {
  it('T1 two starting tills leave the restored sale live without an unfinished notice or fact', async () => {
    const id = await stored(400, true);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const storage = db.pos_orders.storageInstance;
    const query = vi.fn(async (prepared: Parameters<typeof storage.query>[0]) => {
      await gate;
      return storage.query(prepared);
    });
    const orders = Object.create(db.pos_orders, { storageInstance: { value: Object.create(storage, { query: { value: query } }) } });
    const facts: unknown[] = [];
    registerFactsLogger.addSink({ id: 'two-tills', levels: ['info'], write: entry => facts.push(entry.data?.context) });
    let first!: ReturnType<typeof mount>, second!: ReturnType<typeof mount>;
    try {
      act(() => { first = mount(); second = mount({ orders }); });
      await restored(first);
      expect(query).toHaveBeenCalled();
      expect(mountedSales.has(id)).toBe(true);
      const read = vi.spyOn(db.pos_drafts, 'findOne');
      release();
      await waitFor(() => expect(read).toHaveBeenCalledWith(id));
      await settle();
      expect(first.result.current.order).toMatchObject({ id, payments: [{ amountMinor: 400 }] });
      expect(second.result.current.order.lineItems).toEqual([]);
      expect(second.result.current.demoted).toEqual([]);
      expect(facts).toContainEqual(expect.objectContaining({ orderId: id, outcome: 'restored' }));
      expect(facts).not.toContainEqual(expect.objectContaining({ orderId: id, outcome: 'unfinished' }));
      expect(await drafts()).toMatchObject([{ id, live: { sessionId }, payments: [{ amountMinor: 400 }] }]);
    } finally { release(); registerFactsLogger.removeSink('two-tills'); }
  });

  it('T2 a stale startup read cannot demote a fresh claim before its mount effect', async () => {
    const first = mount();
    await settle();
    const id = await stored(400, true);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
    const read = vi.spyOn(storage, 'query').mockImplementationOnce(async prepared => {
      await gate;
      return query(prepared);
    });
    const second = mount({ registerId: 'other' });
    await waitFor(() => expect(read).toHaveBeenCalled());
    await act(async () => {
      expect(await first.result.current.resume(id)).toBeNull();
      const claimed = await drafts();
      expect(claimed[0].live.at).not.toBe(at);
      release();
      await new Promise(resolve => setTimeout(resolve, 60));
      expect(mountedSales.has(id)).toBe(false);
      expect(await drafts()).toEqual(claimed);
    });
    expect(second.result.current.demoted).toEqual([]);
    expect(first.result.current.order.id).toBe(id);
  });

  it('T3 a replacement till waits for the cancelled payment to be stored before its first read', async () => {
    const id = await stored(400, true), first = mount();
    await restored(first);
    await settle();
    const upsert = db.pos_drafts.upsert.bind(db.pos_drafts);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const writes = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('disk full'))
      .mockImplementationOnce(async draft => { await gate; return upsert(draft); });
    act(() => { expect(first.result.current.voidTender(first.result.current.order.payments[0].id)).toBe(true); });
    await waitFor(() => expect(writes).toHaveBeenCalledOnce());
    const read = vi.spyOn(db.pos_drafts.storageInstance, 'query');
    let second!: ReturnType<typeof mount>;
    act(() => { first.unmount(); second = mount(); });
    try {
      await waitFor(() => expect(writes).toHaveBeenCalledTimes(2));
      expect(read).not.toHaveBeenCalled();
    } finally { release(); }
    await waitFor(() => expect(second.result.current.order.id).toBe(id));
    expect(second.result.current.order).toMatchObject({ id, payments: [{ status: 'voided' }], balanceDueMinor: 1000 });
    expect(await drafts()).toMatchObject([{ id, live: { sessionId }, balanceDueMinor: 1000 }]);
  });

  it('T4 the wait for an unanswered last write ends at the save timeout', async () => {
    const id = await stored(400, true), first = mount();
    await restored(first);
    await settle();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const writes = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('disk full'))
      .mockImplementationOnce(async () => { await gate; throw new Error('still full'); });
    act(() => first.result.current.setNote('unsaved'));
    await waitFor(() => expect(writes).toHaveBeenCalledOnce());
    first.unmount();
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(2));
    const read = vi.spyOn(db.pos_drafts.storageInstance, 'query');
    const second = mount({ saveTimeoutMs: 100 });
    try {
      expect(read).not.toHaveBeenCalled();
      await restored(second);
      expect(second.result.current.order).toMatchObject({ id, balanceDueMinor: 600 });
      expect(second.result.current.order.note).not.toBe('unsaved');
    } finally { release(); await settle(); }
  });

  it('T5 the last write gets its turn after another till has restored and edited the sale', async () => {
    const id = await stored(400, true), first = mount();
    await restored(first);
    await settle();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const writes = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('disk full'))
      .mockImplementationOnce(async () => { await gate; throw new Error('still full'); });
    act(() => first.result.current.setNote('failed'));
    await waitFor(() => expect(writes).toHaveBeenCalledOnce());
    act(() => first.result.current.setNote('old till'));
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(2));
    first.unmount();
    const second = mount({ saveTimeoutMs: 50 });
    try {
      await restored(second);
      act(() => second.result.current.setNote('new till'));
      await waitFor(async () => expect(await drafts()).toMatchObject([{ id, note: 'new till' }]));
      expect(mountedSales.has(id)).toBe(true);
    } finally { release(); await settle(); }
    expect(await drafts()).toMatchObject([{ id, live: { sessionId }, note: 'new till' }]);
  });

  it('T6 a failed mark after the claim keeps the sale open and retries the whole draft', async () => {
    const b = createOrderBuilder({ currency: 'EUR', taxContext });
    b.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
    const leg = b.addPayment({ id: uuidv7(), method: 'external', methodId: 'card', captureMode: 'server', amountMinor: 400, status: 'pending', paymentIntentId: 'pi_1' });
    const id = await writeOrderDraft(db.pos_drafts, b.getSnapshot()), key = lateTakenKey(id, leg);
    const doc = await db.pos_drafts.findOne(id).exec(), patch = doc.patch.bind(doc);
    const failMark = vi.fn(() => { throw new Error('disk full'); });
    Object.defineProperty(doc, 'patch', { configurable: true, value: async (record: object) => {
      const written = await patch(record);
      lateTaken.add(key);
      vi.spyOn(db.pos_drafts, 'findOne').mockImplementationOnce(failMark);
      return written;
    } });
    const till = mount();
    const writes = vi.spyOn(db.pos_drafts, 'upsert');
    try {
      // Hold the render's ordinary autosave until the retry has written the mark.
      await act(async () => {
        expect(await till.result.current.resume(id)).toBeNull();
        expect(failMark).toHaveBeenCalledOnce();
        const [claimed] = await drafts();
        expect(claimed.live).toMatchObject({ sessionId });
        expect(claimed.payments[0].providerTaken).not.toBe(true);
        await waitFor(async () => expect(await drafts()).toMatchObject([{ id, live: { sessionId },
          payments: [{ id: leg, providerTaken: true }] }]), { timeout: 4000 });
        expect(writes).toHaveBeenCalledOnce();
      });
      expect(till.result.current.order).toMatchObject({ id, payments: [{ id: leg }] });
      await settle();
      expect(await drafts()).toMatchObject([{ id, payments: [{ id: leg, providerTaken: true }] }]);
    } finally { lateTaken.delete(key); }
  }, 10_000);

  it('T7 a sale whose write failed is stored again as soon as the session goes missing', async () => {
    const options: Options = {};
    const id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    const writes = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('disk full'));
    act(() => till.result.current.setNote('latest'));
    await waitFor(() => expect(writes).toHaveBeenCalledOnce());
    options.session = undefined;
    till.rerender();
    // The retry of the failed write is due only after a second: this write is the session's going away.
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(2), { timeout: 300 });
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, note: 'latest', payments: [{ amountMinor: 400 }], balanceDueMinor: 600 }]);
    options.session = { id: sessionId, sessions: db.register_sessions };
    till.rerender();
    await waitFor(async () => expect(await drafts()).toMatchObject([{ id, live: { sessionId }, note: 'latest',
      payments: [{ amountMinor: 400 }] }]), { timeout: 8000 });
  }, 20_000);

  it('T10 another till holds the live sale between the first read and the claim', async () => {
    const till = mount();
    await settle();
    const id = await stored(400, true), before = await drafts();
    const storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
    const read = vi.spyOn(storage, 'query').mockImplementationOnce(async prepared => {
      mountedSales.set(id, 1);
      return query(prepared);
    });
    try {
      await act(async () => { expect(await till.result.current.resume(id)).toBe('That parked sale is no longer there'); });
      expect(read).toHaveBeenCalled();
      expect(till.result.current.order).toMatchObject({ lineItems: [], payments: [] });
      expect(await drafts()).toEqual(before);
    } finally { mountedSales.delete(id); }
  });
});

describe('cause 1: an edit while the session is away', () => {
  // A sale that holds money takes no line or quantity edit, so the edit is its note.
  const session = () => ({ id: sessionId, sessions: db.register_sessions });
  const partial = { chargedMinor: 200, status: 'captured', providerRefs: { transaction: 'tx-1' } } as const;
  /** A live stored sale of 10.00 with these payments, taken on a separate card machine unless a leg says otherwise. One with a status is not taken yet. */
  async function storedLegs(...legs: { amountMinor: number; method?: 'cash'; reopened?: true; status?: 'pending' | 'authorized'; partial?: typeof partial }[]) {
    const b = createOrderBuilder({ currency: 'EUR', taxContext });
    b.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
    for (const leg of legs) b.addPayment({ id: uuidv7(), method: 'external', ...(leg.status ? {} : { takenAt: at, sessionId }), ...leg });
    return writeOrderDraft(db.pos_drafts, b.getSnapshot(), undefined, { live: { sessionId, registerId, at } });
  }
  /** Restores the stored sale, takes the session away, does `first` and cancels the first payment. */
  async function cancelledWhileAway(options: Options, first?: (sale: ReturnType<typeof useSale>) => void) {
    const till = mount(options);
    await restored(till);
    await settle();
    const before = await drafts(), [leg] = till.result.current.order.payments;
    options.session = undefined;
    till.rerender();
    if (first) act(() => first(till.result.current));
    act(() => { expect(till.result.current.voidTender(leg.id)).toBe(true); });
    expect(till.result.current.order.payments[0]).toMatchObject({ id: leg.id, status: 'voided' });
    await settle();
    return { till, before, leg };
  }

  /** The till goes away and the next one, in session s1 on register-1, restores the sale. */
  async function nextTill(till: ReturnType<typeof mount>) {
    const { id } = till.result.current.order;
    till.unmount();
    const next = mount();
    await waitFor(() => expect(next.result.current.order.id).toBe(id));
    return next.result.current;
  }

  /** A sale restored in session s1, which then goes missing. */
  async function sessionGone() {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    options.session = undefined;
    till.rerender();
    await settle();
    return { id, till };
  }

  it('W1 stores the edit when the database was opened again while the session is away', async () => {
    const { id, till } = await sessionGone();
    await reopenDatabase();
    till.rerender();
    act(() => till.result.current.setNote('after reopening'));
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, note: 'after reopening', payments: [{ amountMinor: 400 }] }]);
  });

  it('W6 keeps the copy when the session goes missing in the render that brings the opened-again database, with no edit', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    options.session = undefined;
    await reopenDatabase();
    till.rerender();
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, payments: [{ amountMinor: 400 }] }]);
  });

  it('W2 the next till restores a sale whose database was opened again while the session was away, with its money', async () => {
    const { id, till } = await sessionGone();
    await reopenDatabase();
    till.rerender();
    act(() => till.result.current.setNote('after reopening'));
    await settle();
    const next = await nextTill(till);
    expect(next.order).toMatchObject({ id, note: 'after reopening', payments: [{ amountMinor: 400 }], balanceDueMinor: 600 });
  });

  it('W3 writes nothing to another database while the session is away', async () => {
    const { id, till } = await sessionGone(), first = db;
    await openDatabase(`${db.name}x`);
    try {
      till.rerender();
      act(() => till.result.current.setNote('elsewhere'));
      await settle();
      expect(await drafts()).toEqual([]);
      const [kept] = (await first.pos_drafts.find().exec()).map(doc => JSON.parse(doc.toJSON().data));
      expect(kept).toMatchObject({ id, live: { sessionId, registerId }, payments: [{ amountMinor: 400 }] });
      expect(kept.note).not.toBe('elsewhere');
      till.unmount();
      await settle();
    } finally { await first.remove(); }
  });

  it('W7 known gap: two stores whose databases have one name on separate storages both keep a sale with money', async () => {
    const { id, till } = await sessionGone(), { name, storage } = db;
    await db.close();
    // Every memory storage shares one table of collections unless it brings its own.
    await openDatabase(name, wrappedValidateAjvStorage({ storage: Object.assign(getRxStorageMemory(), { collectionStates: new Map() }) }));
    expect(await drafts()).toEqual([]);
    till.rerender();
    act(() => till.result.current.setNote('second store'));
    await settle();
    // The till cannot tell the two databases apart: each store needs a database name of its own.
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, note: 'second store', payments: [{ amountMinor: 400 }] }]);
    till.unmount();
    await settle();
    await db.remove();
    await openDatabase(name, storage);
    const [kept] = await drafts();
    expect(kept).toMatchObject({ id, live: { sessionId, registerId }, payments: [{ amountMinor: 400 }] });
    expect(kept.note).not.toBe('second store');
  });

  it('W4 removes the copy of an unpaid sale when the database was opened again while the session is away', async () => {
    const options: Options = {}, id = await stored(0, true), till = mount(options);
    await waitFor(() => expect(till.result.current.order.id).toBe(id));
    await settle();
    // Both in one render: with the session gone first, the copy would be removed before the database is opened again.
    options.session = undefined;
    await reopenDatabase();
    expect(await drafts()).toHaveLength(1);
    till.rerender();
    act(() => till.result.current.setNote('unpaid'));
    await settle();
    expect(await drafts()).toEqual([]);
  });

  it('RN83 removes the open copy of a paid sale that is finished, with no edit, after the database was opened again', async () => {
    const id = await stored(1000), till = mount({ session: undefined });
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await settle();
    await reopenDatabase();
    expect(await drafts()).toMatchObject([{ id, open: { at: expect.any(String) }, balanceDueMinor: 0, payments: [{ amountMinor: 1000 }] }]);
    till.rerender();
    await settle();
    expect(await drafts()).toHaveLength(1);
    await act(async () => { await till.result.current.complete(); });
    expect(till.result.current.stage.kind).toBe('receipt');
    await settle(); // shorter than the first retry, which would remove the copy too
    expect(await drafts()).toEqual([]);
    expect((await db.pos_orders.find().exec()).map(row => row.toJSON())).toMatchObject([{ saleId: id, payments: [{ amountMinor: 1000 }] }]);
  });

  it('U1 stores the edit under the old session, and again once the session is back', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    const before = await drafts();
    expect(before).toMatchObject([{ id, live: { sessionId }, payments: [{ amountMinor: 400 }] }]);
    options.session = undefined;
    till.rerender();
    act(() => till.result.current.setNote('while away'));
    expect(till.result.current.order.note).toBe('while away');
    await settle();
    const away = await drafts();
    expect(away).toMatchObject([{ id, live: { sessionId, registerId }, note: 'while away', payments: [{ amountMinor: 400 }], balanceDueMinor: 600 }]);
    options.session = session();
    till.rerender();
    await waitFor(async () => {
      const [again] = await drafts();
      expect(again).toMatchObject({ id, live: { sessionId, registerId }, note: 'while away', payments: [{ amountMinor: 400 }], balanceDueMinor: 600 });
      expect(again.live.at > away[0].live.at).toBe(true);
    }, { timeout: 8000 });
  }, 20_000);

  it('U1b an earlier write that lands after the edit does not replace the newest sale', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    const { writes, release } = holdWrite();
    try {
      act(() => till.result.current.setNote('first'));
      await waitFor(() => expect(writes).toHaveBeenCalledOnce());
      options.session = undefined;
      till.rerender();
      act(() => till.result.current.setNote('second'));
    } finally { release(); }
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, note: 'second', payments: [{ amountMinor: 400 }] }]);
    options.session = session();
    till.rerender();
    await waitFor(async () => expect(await drafts()).toMatchObject([{ id, live: { sessionId }, note: 'second',
      payments: [{ amountMinor: 400 }] }]), { timeout: 8000 });
  }, 20_000);

  it('U2 the next till gets the newest sale with its money when the session never came back', async () => {
    const options: Options = {}, id = await stored(400, true), first = mount(options);
    await restored(first);
    await settle();
    options.session = undefined;
    first.rerender();
    act(() => first.result.current.setNote('while away'));
    await settle();
    const { order } = await nextTill(first);
    expect(order).toMatchObject({ id, note: 'while away', lineItems: [{ name: 'Shirt' }], payments: [{ amountMinor: 400 }], balanceDueMinor: 600 });
  });

  it('U3 goes on storing a sale whose only money is an entered payment', async () => {
    const b = createOrderBuilder({ currency: 'EUR', taxContext });
    b.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
    const enteredPayment = { paymentId: 'entry', registerId, method: 'external', amountMinor: 1000, at } as const;
    const id = await writeOrderDraft(db.pos_drafts, b.getSnapshot(), undefined, { enteredPayment, live: { sessionId, registerId, at } });
    const options: Options = {}, till = mount(options);
    await restored(till);
    await settle();
    const before = await drafts();
    expect(before).toMatchObject([{ id, enteredPayment, payments: [] }]);
    // Every edit is refused until the cashier answers for the payment; the session going away is itself what asks for a write.
    options.session = undefined;
    till.rerender();
    await settle();
    const away = await drafts();
    expect(away).toMatchObject([{ id, live: { sessionId, registerId }, enteredPayment, payments: [] }]);
    expect(away[0].live.at > before[0].live.at).toBe(true);
    options.session = session();
    till.rerender();
    await waitFor(async () => {
      const [again] = await drafts();
      expect(again).toMatchObject({ id, live: { sessionId }, enteredPayment });
      expect(again.live.at > away[0].live.at).toBe(true);
    }, { timeout: 8000 });
  }, 20_000);

  it('U6 stores nothing for a sale with only reopened payments', async () => {
    const options: Options = {}, id = await stored(400, false, true), till = mount(options);
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    options.session = undefined;
    till.rerender();
    act(() => till.result.current.setNote('while away'));
    expect(till.result.current.order).toMatchObject({ id, note: 'while away' });
    await settle();
    expect(await drafts()).toEqual([]);
    options.session = session();
    till.rerender();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1200)); });
    expect(await drafts()).toEqual([]);
  }, 20_000);

  it.each([
    ['', [], 1000],
    [' beside a reopened one', [{ amountMinor: 300, method: 'cash', reopened: true }], 700],
  ] as const)('U7 a cancelled payment%s is stored as cancelled, and is not held at the next till', async (_, others, due) => {
    const id = await storedLegs({ amountMinor: 400 }, ...others);
    const { till, before, leg } = await cancelledWhileAway({});
    expect(before).toMatchObject([{ id, live: { sessionId }, payments: [{ amountMinor: 400 }, ...others] }]);
    const sale = { id, payments: [{ id: leg.id, amountMinor: 400, status: 'voided' }, ...others], balanceDueMinor: due };
    expect(await drafts()).toMatchObject([{ ...sale, live: { sessionId, registerId } }]);
    expect((await nextTill(till)).order).toMatchObject(sale);
  });

  it('U7b stores the sale with its cancelled payment once the session is back', async () => {
    const options: Options = {}, id = await storedLegs({ amountMinor: 400 });
    const { till, leg } = await cancelledWhileAway(options);
    options.session = session();
    till.rerender();
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, payments: [{ id: leg.id, status: 'voided' }], balanceDueMinor: 1000 }]);
  });

  it('U8 stores a cancelled payment beside one that is still held', async () => {
    const id = await storedLegs({ amountMinor: 400 }, { amountMinor: 300 });
    const { before } = await cancelledWhileAway({});
    expect(before).toMatchObject([{ id, payments: [{ amountMinor: 400 }, { amountMinor: 300 }], balanceDueMinor: 300 }]);
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, payments: [{ amountMinor: 400, status: 'voided' }, { amountMinor: 300 }], balanceDueMinor: 700 }]);
    expect((await drafts())[0].payments[1].status ?? 'captured').toBe('captured');
  });

  it('U12 a cancelled payment and the card amount entered beside it are both kept', async () => {
    const id = await storedLegs({ amountMinor: 400 });
    const { till, before } = await cancelledWhileAway({}, sale => sale.startTender('external'));
    expect(before).toMatchObject([{ id, payments: [{ amountMinor: 400 }], balanceDueMinor: 600 }]);
    const { payments } = till.result.current.order;
    expect(payments).toMatchObject([{ status: 'voided' }, { method: 'external', amountMinor: 600 }]);
    expect(payments[1].takenAt).toBeUndefined();
    const [saved] = await drafts();
    expect(saved).toMatchObject({ id, live: { sessionId, registerId }, enteredPayment: { method: 'external', amountMinor: 600 }, balanceDueMinor: 1000 });
    expect(saved.payments).toMatchObject([{ amountMinor: 400, status: 'voided' }]);
    const next = await nextTill(till);
    expect(next.order).toMatchObject({ id, payments: [{ amountMinor: 400, status: 'voided' }], balanceDueMinor: 1000 });
    expect(next.enteredPayment).toMatchObject({ method: 'external', amountMinor: 600 });
  });

  it('U13 a cancelled payment and one that failed at the reader are both kept', async () => {
    const id = await storedLegs({ amountMinor: 400 });
    const { till, before } = await cancelledWhileAway({}, sale => {
      const reader = sale.addTender({ method: 'external', amountMinor: 600, status: 'pending' });
      expect(sale.setTenderStatus(reader!, 'failed')).toBe(true);
    });
    expect(before).toMatchObject([{ id, payments: [{ amountMinor: 400 }], balanceDueMinor: 600 }]);
    expect(till.result.current.order.payments).toMatchObject([{ status: 'voided' }, { amountMinor: 600, status: 'failed' }]);
    const sale = { id, payments: [{ amountMinor: 400, status: 'voided' }, { amountMinor: 600, status: 'failed' }], balanceDueMinor: 1000 };
    expect(await drafts()).toMatchObject([{ ...sale, live: { sessionId, registerId } }]);
    expect((await nextTill(till)).order).toMatchObject(sale);
  });

  it.each([
    ['U14', 'refunded', 'failed'],
    ['U14b', 'voided', 'voided'],
  ] as const)('%s a part-taken card payment resolved as %s is stored with its resolution', async (_, resolution, status) => {
    const id = await storedLegs({ amountMinor: 400, status: 'pending', partial }), options: Options = {}, till = mount(options);
    await restored(till);
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId }, payments: [{ status: 'pending', partial }] }]);
    options.session = undefined;
    till.rerender();
    act(() => { expect(till.result.current.resolvePartialTender(till.result.current.order.payments[0].id, resolution)).toBe(true); });
    expect(till.result.current.order.payments).toMatchObject([{ status, partial: { resolution } }]);
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, payments: [{ amountMinor: 400, status, partial: { ...partial, resolution } }] }]);
  });

  it.each([
    ['U15 a pending', { status: 'pending' }],
    ['U15b an authorized', { status: 'authorized' }],
    ['U16 a part-taken', { status: 'pending', partial }],
  ] as const)('%s reader payment beside a cancelled one is kept as it is', async (_, reader) => {
    const id = await storedLegs({ amountMinor: 400 }, { amountMinor: 300, ...reader });
    const { before } = await cancelledWhileAway({});
    expect(before).toMatchObject([{ id, payments: [{ amountMinor: 400 }, { amountMinor: 300, ...reader }] }]);
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, payments: [{ amountMinor: 400, status: 'voided' }, { amountMinor: 300, ...reader }] }]);
  });

  it('U17 a card amount entered beside a held payment is stored as entered', async () => {
    const options: Options = {}, id = await storedLegs({ amountMinor: 400 }), till = mount(options);
    await restored(till);
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId }, payments: [{ amountMinor: 400 }] }]);
    options.session = undefined;
    till.rerender();
    act(() => till.result.current.startTender('external'));
    expect(till.result.current.order.payments).toMatchObject([{ amountMinor: 400 }, { amountMinor: 600 }]);
    await settle();
    const [saved] = await drafts();
    expect(saved).toMatchObject({ id, live: { sessionId, registerId }, enteredPayment: { method: 'external', amountMinor: 600 }, balanceDueMinor: 600 });
    expect(saved.payments).toMatchObject([{ amountMinor: 400 }]);
  });

  it('U17b a card amount entered alone stays stored', async () => {
    const options: Options = {}, id = await storedLegs(), till = mount(options);
    await waitFor(() => expect(till.result.current.order.id).toBe(id));
    await settle();
    // Filled in from the cart: startTender would pin the session, and it would not be missing.
    act(() => till.result.current.setTender({ method: 'external', amountMinor: 1000 }));
    await settle();
    const before = await drafts();
    expect(before).toMatchObject([{ id, live: { sessionId }, payments: [], enteredPayment: { amountMinor: 1000 } }]);
    options.session = undefined;
    till.rerender();
    await settle();
    expect(till.result.current.order.payments).toMatchObject([{ amountMinor: 1000 }]);
    const away = await drafts();
    expect(away).toMatchObject([{ id, live: { sessionId, registerId }, payments: [], enteredPayment: { method: 'external', amountMinor: 1000 } }]);
    expect(away[0].live.at > before[0].live.at).toBe(true);
  });

  it('U18 a payment that failed at the reader is stored as failed', async () => {
    const options: Options = {}, id = await storedLegs({ amountMinor: 400, status: 'pending' }), till = mount(options);
    await restored(till);
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId }, payments: [{ status: 'pending' }] }]);
    options.session = undefined;
    till.rerender();
    act(() => { expect(till.result.current.setTenderStatus(till.result.current.order.payments[0].id, 'failed')).toBe(true); });
    expect(till.result.current.order.payments).toMatchObject([{ status: 'failed' }]);
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, payments: [{ amountMinor: 400, status: 'failed' }], balanceDueMinor: 1000 }]);
  });

  it('U19 keeps a sale with an entered payment beside a cancelled one', async () => {
    const id = await storedLegs({ amountMinor: 400 }), first = mount();
    await restored(first);
    await settle();
    act(() => { expect(first.result.current.voidTender(first.result.current.order.payments[0].id)).toBe(true); });
    act(() => first.result.current.startTender('external'));
    await settle();
    first.unmount();
    const options: Options = {}, till = mount(options);
    await restored(till);
    await settle();
    const before = await drafts();
    expect(before).toMatchObject([{ id, live: { sessionId }, payments: [{ status: 'voided' }], enteredPayment: { amountMinor: 1000 } }]);
    options.session = undefined;
    till.rerender();
    await settle();
    const [saved] = await drafts();
    expect(saved).toMatchObject({ id, live: { sessionId, registerId }, enteredPayment: { method: 'external', amountMinor: 1000 } });
    expect(saved.payments).toMatchObject([{ amountMinor: 400, status: 'voided' }]);
    expect(saved.live.at > before[0].live.at).toBe(true);
  });

  it('U20 keeps an entered payment when the cancelled one beside it was stored before the session went missing', async () => {
    const options: Options = {}, id = await storedLegs({ amountMinor: 400 }), till = mount(options);
    await restored(till);
    await settle();
    act(() => { expect(till.result.current.voidTender(till.result.current.order.payments[0].id)).toBe(true); });
    // From the cart: startTender would pin the session, and it would not be missing.
    act(() => till.result.current.setTender({ method: 'external', amountMinor: 1000 }));
    await settle();
    const before = await drafts();
    expect(before).toMatchObject([{ id, payments: [{ status: 'voided' }], enteredPayment: { amountMinor: 1000 } }]);
    options.session = undefined;
    till.rerender();
    await settle();
    const [saved] = await drafts();
    expect(saved).toMatchObject({ id, live: { sessionId, registerId }, enteredPayment: { method: 'external', amountMinor: 1000 }, balanceDueMinor: 1000 });
    expect(saved.payments).toMatchObject([{ amountMinor: 400, status: 'voided' }]);
    expect(saved.live.at > before[0].live.at).toBe(true);
    const next = await nextTill(till);
    expect(next.order).toMatchObject({ id, payments: [{ amountMinor: 400, status: 'voided' }] });
    expect(next.enteredPayment).toMatchObject({ method: 'external', amountMinor: 1000 });
  });

  it('U21 keeps the sale when the only payment in motion beside a cancelled one fails', async () => {
    const options: Options = {}, id = await storedLegs({ amountMinor: 400 }), till = mount(options);
    await restored(till);
    await settle();
    act(() => { expect(till.result.current.voidTender(till.result.current.order.payments[0].id)).toBe(true); });
    let reader!: string | null;
    act(() => { reader = till.result.current.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    await settle();
    expect(await drafts()).toMatchObject([{ id, payments: [{ status: 'voided' }, { id: reader, status: 'pending' }] }]);
    options.session = undefined;
    till.rerender();
    act(() => { expect(till.result.current.setTenderStatus(reader!, 'failed')).toBe(true); });
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, balanceDueMinor: 1000,
      payments: [{ amountMinor: 400, status: 'voided' }, { id: reader, amountMinor: 1000, status: 'failed' }] }]);
  });

  it('U22 stores a payment taken while the session is away and the one cancelled after it', async () => {
    const id = await storedLegs({ amountMinor: 400 });
    const { till, before } = await cancelledWhileAway({}, sale => {
      expect(sale.addTender({ method: 'cash', amountMinor: 600 })).toEqual(expect.any(String));
    });
    expect(before).toMatchObject([{ id, payments: [{ amountMinor: 400 }], balanceDueMinor: 600 }]);
    const sale = { id, payments: [{ amountMinor: 400, status: 'voided' }, { method: 'cash', amountMinor: 600, takenAt: expect.any(String) }], paidMinor: 600, balanceDueMinor: 400 };
    expect(await drafts()).toMatchObject([{ ...sale, live: { sessionId, registerId } }]);
    expect((await nextTill(till)).order).toMatchObject(sale);
  });

  it('U23 stores the sale under its old register when the register changes while the session is away', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    options.session = undefined;
    options.registerId = 'register-2';
    till.rerender();
    act(() => till.result.current.setNote('while away'));
    await settle();
    const sale = { id, note: 'while away', payments: [{ amountMinor: 400 }], balanceDueMinor: 600 };
    expect(await drafts()).toMatchObject([{ ...sale, live: { sessionId, registerId: 'register-1' } }]);
    expect((await nextTill(till)).order).toMatchObject(sale);
  });

  it('U24 writes nothing to another drafts collection while the session is away', async () => {
    await db.addCollections({ other_drafts: { schema: orderDraftSchema } });
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    const before = await drafts();
    expect(before).toMatchObject([{ id, live: { sessionId }, payments: [{ amountMinor: 400 }] }]);
    options.session = undefined;
    options.drafts = db.other_drafts;
    till.rerender();
    act(() => till.result.current.setNote('while away'));
    expect(till.result.current.order.note).toBe('while away');
    await settle();
    expect(await db.other_drafts.find().exec()).toEqual([]);
    expect(await drafts()).toEqual(before);
  });

  it('U25 retries a write that failed without a session while the session is still missing', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    const before = await drafts(), writes = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('disk full'));
    options.session = undefined;
    act(() => till.result.current.setNote('newest')); // renders without the session too, so one write is asked for
    await settle();
    expect(writes).toHaveBeenCalledOnce();
    expect(await drafts()).toEqual(before);
    await waitFor(async () => expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, note: 'newest',
      payments: [{ amountMinor: 400 }], balanceDueMinor: 600 }]), { timeout: 4000 });
    expect(writes).toHaveBeenCalledTimes(2);
  }, 10_000);

  it('U28 stores the newest sale when the till goes away without a session after a failed write', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    const before = await drafts(), writes = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('disk full'));
    options.session = undefined;
    act(() => till.result.current.setNote('newest'));
    await settle();
    expect(writes).toHaveBeenCalledOnce();
    expect(await drafts()).toEqual(before);
    const { order } = await nextTill(till);
    expect(order).toMatchObject({ id, note: 'newest', payments: [{ amountMinor: 400 }], balanceDueMinor: 600 });
  });

  it('U29 goes on storing a sale that was begun and paid in part at this till', async () => {
    const options: Options = {}, till = mount(options);
    act(() => { expect(till.result.current.addCustomLine({ name: 'Mug', priceMinor: 1000 })).toHaveProperty('id'); });
    const { id } = till.result.current.order;
    act(() => { expect(till.result.current.addTender({ method: 'cash', amountMinor: 400 })).toEqual(expect.any(String)); });
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, payments: [{ amountMinor: 400 }] }]);
    options.session = undefined;
    till.rerender();
    act(() => till.result.current.setNote('while away'));
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, note: 'while away', payments: [{ amountMinor: 400 }] }]);
  });

  it('U30 a parked sale is still stored when the session goes missing as it is resumed', async () => {
    const options: Options = {}, id = await stored(400), till = mount(options);
    await settle();
    await act(async () => {
      expect(await till.result.current.resume(id)).toBeNull();
      // Before the till has rendered the sale, so nothing but the resume itself has said where its copy is.
      options.session = undefined;
      till.rerender();
    });
    await settle();
    act(() => till.result.current.setNote('while away'));
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, note: 'while away', payments: [{ amountMinor: 400 }] }]);
  });

  it('U26 stores the sale under the new session when another one comes back', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    options.session = undefined;
    till.rerender();
    act(() => till.result.current.setNote('while away'));
    await settle();
    options.session = { ...session(), id: 's2' };
    till.rerender();
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId: 's2', registerId }, note: 'while away', payments: [{ amountMinor: 400 }] }]);
    expect(till.result.current.demoted).toEqual([]);
  });

  it('U27 lists the sale with its newest payments at a next till in another session', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    options.session = undefined;
    till.rerender();
    act(() => { expect(till.result.current.addTender({ method: 'cash', amountMinor: 300 })).toEqual(expect.any(String)); });
    await settle();
    till.unmount();
    const next = mount({ session: { ...session(), id: 's2' } });
    await waitFor(() => expect(next.result.current.demoted).toEqual([{ id, reason: 'other-session' }]));
    expect(next.result.current.order).toMatchObject({ lineItems: [], payments: [] });
    const [saved] = await drafts();
    expect(saved).toMatchObject({ id, unfinished: { sessionId }, payments: [{ amountMinor: 400 }, { method: 'cash', amountMinor: 300 }], balanceDueMinor: 300 });
    expect(saved).not.toHaveProperty('live');
  });

  it('U9 stores the newest sale at once when the session is back, before the retry is due', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    options.session = undefined;
    till.rerender();
    act(() => till.result.current.setNote('while away'));
    await settle();
    options.session = session();
    till.rerender();
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, note: 'while away', payments: [{ amountMinor: 400 }] }]);
  });

  it('U10 stores a sale whose first payment was taken while the session was away', async () => {
    const options: Options = {}, till = mount(options);
    act(() => { expect(till.result.current.addCustomLine({ name: 'Mug', priceMinor: 1000 })).toHaveProperty('id'); });
    const { id } = till.result.current.order;
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId }, payments: [] }]);
    options.session = undefined;
    till.rerender();
    await settle();
    expect(await drafts()).toEqual([]);
    act(() => till.result.current.startTender('cash'));
    act(() => { expect(till.result.current.addTender({ method: 'cash', amountMinor: 400 })).toEqual(expect.any(String)); });
    await settle();
    const [open] = await drafts(); // #2898: an open copy until a session returns
    expect(open).toMatchObject({ id, open: { at: expect.any(String) }, payments: [{ method: 'cash', amountMinor: 400 }] });
    expect(open).not.toHaveProperty('live');
    options.session = session();
    till.rerender();
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId, registerId }, payments: [{ method: 'cash', amountMinor: 400 }], balanceDueMinor: 600 }]);
  });

  it('U11 writes nothing when one session follows another without a gap', async () => {
    const options: Options = {}, id = await stored(400, true), till = mount(options);
    await restored(till);
    await settle();
    const before = await drafts(), writes = vi.spyOn(db.pos_drafts, 'upsert');
    expect(before).toMatchObject([{ id, live: { sessionId }, payments: [{ amountMinor: 400 }] }]);
    options.session = { ...session(), id: 's2' };
    till.rerender();
    await settle();
    expect(writes).not.toHaveBeenCalled();
    expect(await drafts()).toEqual(before);
  });
});

describe('cause 1: the start of the next till', () => {
  it('U4 waits for an ordinary write that was still under way at unmount', async () => {
    const id = await stored(400, true), first = mount();
    await restored(first);
    await settle();
    const { writes, release } = holdWrite();
    let second!: ReturnType<typeof mount>;
    try {
      act(() => first.result.current.setNote('edited'));
      await waitFor(() => expect(writes).toHaveBeenCalledOnce());
      act(() => { first.unmount(); second = mount(); });
      await settle();
      expect(second.result.current.order.lineItems).toEqual([]);
    } finally { release(); }
    await restored(second);
    expect(second.result.current.order).toMatchObject({ id, note: 'edited', payments: [{ amountMinor: 400 }], balanceDueMinor: 600 });
  });

  it('U5 lists every stored sale when restoring the newest throws', async () => {
    const newest = await stored(400, true), older = await stored(300, true);
    const doc = await db.pos_drafts.findOne(older).exec();
    await doc.patch({ data: JSON.stringify({ ...JSON.parse(doc.data), live: { sessionId, registerId, at: '2026-12-23T09:00:00.000Z' } }) });
    // The claim fails after the sale was rendered, so this till still counts it as mounted when the loop starts.
    const claim = vi.spyOn(db.pos_drafts.storageInstance, 'bulkWrite').mockImplementationOnce(async () => {
      await vi.waitFor(() => expect(mountedSales.has(newest)).toBe(true));
      throw new Error('disk full');
    });
    const facts: unknown[] = [];
    registerFactsLogger.addSink({ id: 'failed-restore', levels: ['warn'], write: entry => facts.push(entry.data?.context) });
    try {
      const till = mount();
      await waitFor(() => expect(till.result.current.demoted.map(entry => entry.id).sort()).toEqual([newest, older].sort()));
      await settle();
      expect(claim).toHaveBeenCalled();
      expect(till.result.current.order).toMatchObject({ lineItems: [], payments: [] });
      expect(facts).toEqual([expect.objectContaining({ type: 'register.sale-autosave-failed', orderId: '', error: 'disk full' })]);
    } finally { registerFactsLogger.removeSink('failed-restore'); }
    const saved = await drafts();
    expect(saved).toHaveLength(2);
    for (const [id, amountMinor] of [[newest, 400], [older, 300]]) {
      const sale = saved.find(draft => draft.id === id);
      expect(sale).toMatchObject({ unfinished: { sessionId }, payments: [{ amountMinor }] });
      expect(sale).not.toHaveProperty('live');
    }
  });
});

describe('cause 2: a live draft that newSale() left behind', () => {
  const GONE = 'That parked sale is no longer there';
  const failRemoval = () => vi.spyOn(db.pos_drafts.storageInstance, 'bulkWrite').mockRejectedValueOnce(new Error('disk gone'));
  /** A till with an unpaid sale open and stored live. */
  async function openSale() {
    const id = await stored(0, true), till = mount();
    await waitFor(() => expect(till.result.current.order).toMatchObject({ id, lineItems: [{ name: 'Shirt' }] }));
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    return { id, till };
  }
  /** Mounts the next till, which must start empty: nothing restored, listed or reported. */
  async function nextTill(options: Options = {}) {
    const facts: unknown[] = [];
    registerFactsLogger.addSink({ id: 'next-till', levels: ['info'], write: entry => facts.push(entry.data?.context) });
    try {
      const till = mount(options);
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
      expect(till.result.current).toMatchObject({ order: { lineItems: [], payments: [] }, demoted: [] });
      expect(facts).not.toContainEqual(expect.objectContaining({ type: 'register.sale-restored' }));
    } finally { registerFactsLogger.removeSink('next-till'); }
  }

  it('K3 is not restored beside the copy the app parked', async () => {
    const { id, till } = await openSale();
    failRemoval();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    till.unmount();
    vi.restoreAllMocks();
    await nextTill();
    expect(await drafts()).toEqual([]);
  });

  it('V1 is removed by the retry while the till stays open', async () => {
    const { id, till } = await openSale();
    failRemoval();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    await waitFor(async () => expect(await drafts()).toEqual([]), { timeout: 4000 });
    expect(leftSalesOf(db.pos_drafts)).toEqual([]);
  }, 20_000);

  it('V2 is not restored while its removal keeps failing, and goes at the first try that works', async () => {
    const { id, till } = await openSale();
    const storage = db.pos_drafts.storageInstance, write = storage.bulkWrite.bind(storage);
    // Only removals fail, so a till that restored or listed the sale could write that.
    const disk = vi.spyOn(storage, 'bulkWrite').mockImplementation(async (rows, context) => {
      if (context === 'rx-collection-bulk-remove') throw new Error('disk gone');
      return write(rows, context);
    });
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    till.unmount();
    await nextTill();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    disk.mockRestore();
    await waitFor(async () => expect(await drafts()).toEqual([]), { timeout: 8000 });
  }, 20_000);

  it('V3 is not restored by a till that reads before a slow removal lands', async () => {
    const { till } = await openSale();
    const storage = db.pos_drafts.storageInstance, write = storage.bulkWrite.bind(storage);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const removal = vi.spyOn(storage, 'bulkWrite').mockImplementationOnce(async (rows, context) => { await gate; return write(rows, context); });
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await waitFor(() => expect(removal).toHaveBeenCalledOnce());
    till.unmount();
    try { await nextTill({ saveTimeoutMs: 100 }); }
    finally { release(); await settle(); }
    expect(await drafts()).toEqual([]);
  });

  it('V4 two sales left one after the other are both removed by the retries', async () => {
    const { id, till } = await openSale(), other = await stored(0);
    failRemoval();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    await act(async () => { expect(await till.result.current.resume(other)).toBeNull(); });
    await settle();
    failRemoval();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    expect(leftSalesOf(db.pos_drafts).sort()).toEqual([id, other].sort());
    // Before the second step of the back-off, so one try has to take both.
    await waitFor(async () => expect(await drafts()).toEqual([]), { timeout: 3000 });
    till.unmount();
    await nextTill();
  }, 20_000);

  it('V5 a sale parked while the removal fails can be resumed, and is then stored and restored as any other', async () => {
    const { id, till } = await openSale();
    const read = vi.spyOn(db.pos_drafts, 'findOne').mockImplementationOnce(() => { throw new Error('disk gone'); });
    await act(async () => { expect(await till.result.current.park()).toBeNull(); });
    await settle();
    expect(read).toHaveBeenCalledOnce();
    expect(leftSalesOf(db.pos_drafts)).toEqual([id]);
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1200)); });
    expect(till.result.current.order.id).toBe(id);
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    till.unmount();
    const again = mount();
    await waitFor(() => expect(again.result.current.order).toMatchObject({ id, lineItems: [{ name: 'Shirt' }] }));
  }, 20_000);

  it('V6 cannot be resumed while its live copy is still stored', async () => {
    const { id, till } = await openSale();
    failRemoval();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    const before = await drafts(), empty = till.result.current.order;
    expect(before).toMatchObject([{ id, live: { sessionId } }]);
    await act(async () => { expect(await till.result.current.resume(id)).toBe(GONE); });
    expect(till.result.current.order).toBe(empty);
    expect(await drafts()).toEqual(before);
  });

  describe('V7 newSale() returns the refusal it shows and leaves nothing', () => {
    function refuses(till: ReturnType<typeof mount>, sentence: string) {
      const { order } = till.result.current;
      act(() => { expect(till.result.current.newSale()).toEqual(sentence); });
      expect(till.result.current.error).toEqual(sentence);
      expect(till.result.current.order).toBe(order);
      expect(leftSalesOf(db.pos_drafts)).toEqual([]);
    }

    it('while a park is in flight', async () => {
      const { till } = await openSale(), { release } = holdWrite();
      let parking!: Promise<string | null>;
      act(() => { parking = till.result.current.park(); });
      try { refuses(till, SALE_SAVING); }
      finally { release(); await act(async () => { expect(await parking).toBeNull(); }); }
    });

    it.each([
      ['an entered payment', false, expect.stringContaining('was entered on this sale but never completed')],
      ['a card payment in motion', true, SALE_CARD_IN_PROGRESS],
    ])('with %s', async (_, card, sentence) => {
      const b = createOrderBuilder({ currency: 'EUR', taxContext });
      b.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
      if (card) b.addPayment({ id: uuidv7(), method: 'external', methodId: 'card', captureMode: 'server', amountMinor: 400, status: 'pending', paymentIntentId: 'pi_1' });
      const enteredPayment = card ? undefined : { paymentId: 'entry', registerId, method: 'external', amountMinor: 1000, at } as const;
      await writeOrderDraft(db.pos_drafts, b.getSnapshot(), undefined, { enteredPayment, live: { sessionId, registerId, at } });
      const till = mount();
      await restored(till);
      await settle();
      refuses(till, sentence);
    });

    it.each([
      ['a card payment in motion', SALE_FINISHED_ELSEWHERE_IN_MOTION, { method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', paymentIntentId: 'pi_1' }],
      ['cash taken here', SALE_FINISHED_ELSEWHERE_PAID, { method: 'cash', takenAt: at, sessionId }],
      ['a card charged on the reader', SALE_FINISHED_ELSEWHERE_READER, { method: 'external', methodId: 'card', captureMode: 'server', takenAt: at, sessionId, paymentIntentId: 'pi_1' }],
      ['an entered payment', SALE_FINISHED_ELSEWHERE_OPEN, undefined],
    ] as const)('on a sale another order finished, with %s', async (_, sentence, leg) => {
      const b = createOrderBuilder({ currency: 'EUR', taxContext });
      b.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
      if (leg) b.addPayment({ id: uuidv7(), amountMinor: 400, ...leg });
      const enteredPayment = leg ? undefined : { paymentId: 'entry', registerId, method: 'external', amountMinor: 1000, at } as const;
      const id = await writeOrderDraft(db.pos_drafts, b.getSnapshot(), undefined, { enteredPayment, live: { sessionId, registerId, at } });
      const other = createOrderBuilder({ currency: 'EUR', taxContext });
      other.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
      other.addPayment({ id: uuidv7(), method: 'cash', amountMinor: 1000, takenAt: '2026-12-23T11:00:00.000Z', sessionId });
      await db.pos_orders.insert({ ...finalizeOrder(other.getSnapshot(), { capabilities: { orderCreate: 12 }, registerId }), saleId: id });
      const till = mount();
      await restored(till);
      await waitFor(() => expect(till.result.current.finishedElsewhere).toBe(sentence));
      await settle();
      refuses(till, sentence);
    });

    it('with a payment taken', async () => {
      await stored(400, true);
      const till = mount();
      await restored(till);
      await settle();
      refuses(till, SALE_PARTLY_PAID);
    });

    it('while the sale completes, and after a save that failed', async () => {
      await stored(1000, true);
      const till = mount({ onSaleCompleted: async () => { throw new Error('offline'); } });
      await restored(till);
      await settle();
      let completing!: Promise<void>;
      act(() => { completing = till.result.current.complete(); });
      refuses(till, SALE_SAVING);
      await act(async () => { await completing; });
      expect(till.result.current.error).toContain('offline');
      refuses(till, SALE_SAVING);
    });
  });

  it('V8 newSale() on the receipt returns null and leaves no mark', async () => {
    await stored(1000, true);
    const till = mount();
    await restored(till);
    await settle();
    await act(async () => { await till.result.current.complete(); });
    expect(till.result.current.stage.kind).toBe('receipt');
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    expect(till.result.current).toMatchObject({ stage: { kind: 'cart' }, order: { lineItems: [], payments: [] }, error: null });
    await settle();
    expect(leftSalesOf(db.pos_drafts)).toEqual([]);
    expect(await drafts()).toEqual([]);
  });

  it('V9 the retry of one till leaves the open sale of another alone', async () => {
    const { till } = await openSale(), other = await stored(0), second = mount();
    await settle();
    await act(async () => { expect(await second.result.current.resume(other)).toBeNull(); });
    await settle();
    failRemoval();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    expect(await drafts()).toHaveLength(2);
    await waitFor(async () => expect(await drafts()).toMatchObject([{ id: other, live: { sessionId } }]), { timeout: 4000 });
    expect(second.result.current).toMatchObject({ order: { id: other, lineItems: [{ name: 'Shirt' }] }, demoted: [] });
  }, 20_000);

  it('V10 the retry skips a left sale that a till holds open', async () => {
    const { id, till } = await openSale();
    failRemoval();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    mountedSales.set(id, 1);
    try {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 1200)); });
      expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    } finally { mountedSales.delete(id); }
  }, 20_000);

  it('V11 an open sale emptied by the cashier is not marked when its removal fails', async () => {
    const { id, till } = await openSale();
    failRemoval();
    act(() => till.result.current.remove(till.result.current.order.lineItems[0].id));
    await settle();
    expect(till.result.current.order).toMatchObject({ id, lineItems: [] });
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    expect(leftSalesOf(db.pos_drafts)).toEqual([]);
  });

  /** Refuses every removal and nothing else, so the retries fail too. */
  function refuseRemovals() {
    const storage = db.pos_drafts.storageInstance, write = storage.bulkWrite.bind(storage);
    return vi.spyOn(storage, 'bulkWrite').mockImplementation(async (rows, context) => {
      if (context === 'rx-collection-bulk-remove') throw new Error('disk gone');
      return write(rows, context);
    });
  }

  /** A paid sale left on its receipt while its live copy cannot be removed, then refused by the store and reopened. */
  async function reopenedAfterLeft() {
    const id = await stored(1000, true);
    // reopenRefusedOrder looks the draft up by the order's id, so this app stores the order under the sale's own id.
    const till = mount({ onSaleCompleted: async sold => { await db.pos_orders.insert({ ...sold, id: sold.saleId }); } });
    await restored(till);
    await settle();
    const disk = refuseRemovals();
    await act(async () => { await till.result.current.complete(); });
    expect(till.result.current.stage.kind).toBe('receipt');
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    expect(isLeft(db.pos_drafts, id)).toBe(true);
    await (await db.pos_orders.findOne(id).exec()).patch({ syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'x' } });
    await reopenRefusedOrder(id, { orders: db.pos_orders, drafts: db.pos_drafts, sessions: db.register_sessions, taxContext, capabilities: { orderCreate: 12 } });
    const [saved] = await drafts();
    expect(saved).toMatchObject({ id, payments: [{ amountMinor: 1000, reopened: true }] });
    expect(saved).not.toHaveProperty('live');
    // A resume of reopened payments alone removes the parked copy, so removals work again from here.
    disk.mockRestore();
    return { id, till };
  }

  it('V12 a refused sale reopened over its left copy can be resumed with its money', async () => {
    const { id, till } = await reopenedAfterLeft();
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    expect(till.result.current.order).toMatchObject({ id, lineItems: [{ name: 'Shirt' }], payments: [{ amountMinor: 1000, reopened: true }], balanceDueMinor: 0 });
  });

  it('V12b the retry ends the mark and keeps the reopened sale', async () => {
    const { id } = await reopenedAfterLeft();
    await waitFor(() => expect(leftSalesOf(db.pos_drafts)).toEqual([]), { timeout: 8000 });
    await settle();
    const saved = await drafts();
    expect(saved).toMatchObject([{ id, payments: [{ amountMinor: 1000, reopened: true }] }]);
    expect(saved[0]).not.toHaveProperty('live');
  }, 20_000);

  /** Store order 41, reopened, with one unpaid line. */
  function storeOrder() {
    const b = createOrderBuilder({ currency: 'EUR', taxContext, storeOrder: { id: '41', revision: '1' } });
    b.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
    return b.getSnapshot();
  }
  /** Opens the store order, and stores it live. */
  async function openStored(till: ReturnType<typeof mount>, order: ReturnType<typeof storeOrder>) {
    await settle();
    act(() => { expect(till.result.current.openStoreOrder(order)).toBeNull(); });
    await settle();
    expect(await drafts()).toMatchObject([{ id: order.id, live: { sessionId }, storeOrder: { id: '41' } }]);
  }
  async function leave(till: ReturnType<typeof mount>, id: string) {
    failRemoval();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    expect(isLeft(db.pos_drafts, id)).toBe(true);
  }

  it('V13 a left store order that is opened again is stored and restored as any other', async () => {
    const till = mount(), order = storeOrder();
    await openStored(till, order);
    await leave(till, order.id);
    act(() => { expect(till.result.current.openStoreOrder(order)).toBeNull(); });
    expect(isLeft(db.pos_drafts, order.id)).toBe(false);
    await settle();
    till.unmount();
    const again = mount();
    await waitFor(() => expect(again.result.current.order).toMatchObject({ id: order.id, storeOrder: { id: '41' }, lineItems: [{ name: 'Shirt' }] }));
    await settle();
    expect(await drafts()).toMatchObject([{ id: order.id, live: { sessionId } }]);
  });

  it.each([['V14', false], ['V14b in one tick, its removal failing,', true]] as const)('%s a left store order opened again with no session and left again is not restored', async (_, oneTick) => {
    const options: Options = {}, till = mount(options), order = storeOrder();
    await openStored(till, order);
    await leave(till, order.id);
    options.session = undefined;
    till.rerender();
    if (oneTick) failRemoval();
    act(() => {
      expect(till.result.current.openStoreOrder(order)).toBeNull();
      if (oneTick) expect(till.result.current.newSale()).toBeNull();
    });
    await settle();
    if (oneTick) expect(isLeft(db.pos_drafts, order.id)).toBe(true);
    else act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    till.unmount();
    await nextTill();
    expect(await drafts()).toEqual([]);
  });

  it('V15 a store order counts as held while a till has it open, not by the copy newSale() left', async () => {
    const first = mount(), order = storeOrder();
    await openStored(first, order);
    const second = mount();
    await settle();
    expect(second.result.current.order.id).not.toBe(order.id);
    expect(await second.result.current.holdsStoreOrder('41')).toBe(true);
    await leave(first, order.id);
    expect(await second.result.current.holdsStoreOrder('41')).toBe(false);
    expect(await first.result.current.holdsStoreOrder('41')).toBe(false);
  });

  it('V16 the mark outlives a database closed and opened again, and holds for that database and collection only', async () => {
    const { id, till } = await openSale();
    refuseRemovals();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    till.unmount();
    await settle();
    const { name, storage } = db;
    await reopenDatabase();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    expect(isLeft(db.pos_drafts, id)).toBe(true);
    expect(isLeft(db.pos_orders, id)).toBe(false);
    const other = await createRxDatabase({ name: `${name}x`, storage, multiInstance: false });
    try {
      await other.addCollections({ pos_drafts: { schema: orderDraftSchema } });
      expect(isLeft(other.pos_drafts, id)).toBe(false);
    } finally { await other.remove(); }
    await nextTill();
    expect(await drafts()).toEqual([]);
  });

  it('V17 reports one failure per left sale, however often the retry fails', async () => {
    const { id, till } = await openSale(), other = await stored(0), disk = refuseRemovals(), failed: unknown[] = [];
    registerFactsLogger.addSink({ id: 'left-failures', levels: ['warn'], write: entry => failed.push(entry.data?.context) });
    try {
      act(() => { expect(till.result.current.newSale()).toBeNull(); });
      await act(async () => { expect(await till.result.current.resume(other)).toBeNull(); });
      await settle();
      act(() => { expect(till.result.current.newSale()).toBeNull(); });
      // Two at once, then two rounds of the retry with two each.
      await waitFor(() => expect(disk.mock.calls.filter(([, context]) => context === 'rx-collection-bulk-remove').length).toBeGreaterThanOrEqual(6), { timeout: 9000 });
      await settle();
    } finally { registerFactsLogger.removeSink('left-failures'); }
    expect(leftSalesOf(db.pos_drafts).sort()).toEqual([id, other].sort());
    expect(failed).toHaveLength(2);
    for (const orderId of [id, other]) expect(failed).toContainEqual(expect.objectContaining({ type: 'register.sale-autosave-failed', orderId }));
  }, 20_000);

  it('V18 the retry can be planned again after React ran the effects down and up', async () => {
    let mode: 'visible' | 'hidden' = 'visible';
    const id = await stored(0, true), till = mount({}, children => <Activity mode={mode}>{children}</Activity>);
    await waitFor(() => expect(till.result.current.order.id).toBe(id));
    await settle();
    await leave(till, id);
    for (mode of ['hidden', 'visible'] as const) till.rerender();
    const other = await stored(0);
    await act(async () => { expect(await till.result.current.resume(other)).toBeNull(); });
    await settle();
    failRemoval();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    expect(leftSalesOf(db.pos_drafts).sort()).toEqual([id, other].sort());
    await waitFor(async () => expect(await drafts()).toEqual([]), { timeout: 4000 });
    expect(leftSalesOf(db.pos_drafts)).toEqual([]);
  }, 20_000);

  it('W5 known gap: a page loaded again forgets a sale that was left, and restores it', async () => {
    const { id, till } = await openSale();
    refuseRemovals();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    await settle();
    till.unmount();
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: { sessionId } }]);
    unmarkLeft(db.pos_drafts, id); // the list is in the page's memory
    const next = mount();
    await waitFor(() => expect(next.result.current.order).toMatchObject({ id, lineItems: [{ name: 'Shirt' }] }));
  });

  it('V19 a sale left while the next till reads its orders is neither restored nor listed', async () => {
    const id = await stored(0, true), facts: unknown[] = [];
    const storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const read = vi.spyOn(storage, 'query').mockImplementationOnce(async prepared => { await gate; return query(prepared); });
    registerFactsLogger.addSink({ id: 'left-late', levels: ['info'], write: entry => facts.push(entry.data?.context) });
    try {
      const till = mount();
      await waitFor(() => expect(read).toHaveBeenCalled());
      markLeft(db.pos_drafts, id);
      release();
      await waitFor(async () => expect(await drafts()).toEqual([]));
      await settle();
      expect(till.result.current).toMatchObject({ order: { lineItems: [], payments: [] }, demoted: [] });
      expect(facts).not.toContainEqual(expect.objectContaining({ type: 'register.sale-restored' }));
      expect(leftSalesOf(db.pos_drafts)).toEqual([]);
    } finally { release(); registerFactsLogger.removeSink('left-late'); }
  });
});

describe('#3517: a stored sale with cash taken while there was no register session', () => {
  it('N1 asks for an approval before it is discarded at the next till', async () => {
    const options: Options = {}, till = mount(options);
    act(() => { till.result.current.addCustomLine({ name: 'Mug', priceMinor: 1000 }); });
    act(() => { till.result.current.addTender({ method: 'cash', amountMinor: 400 }); });
    await settle();
    act(() => { expect(till.result.current.voidTender(till.result.current.order.payments[0].id)).toBe(true); });
    options.session = undefined;
    till.rerender();
    act(() => { till.result.current.addTender({ method: 'cash', amountMinor: 600 }); });
    await settle();
    const { id } = till.result.current.order, before = await drafts();
    expect(before).toMatchObject([{ id, payments: [{ amountMinor: 400, status: 'voided' }, { amountMinor: 600 }], balanceDueMinor: 400 }]);
    expect(before[0].payments[1].sessionId).toBeUndefined();
    till.unmount();

    const next = mount({ session: { id: 's2', sessions: db.register_sessions } });
    await waitFor(() => expect(next.result.current.demoted).toMatchObject([{ id, reason: 'other-session' }]));
    const stored = await drafts();
    const parked = renderHook(() => useParkedSales(db.pos_drafts));
    await act(async () => { await expect(parked.result.current.discard(id)).rejects.toThrow(PARKED_DISCARD_NEEDS_APPROVAL); });
    expect(await drafts()).toEqual(stored);
    await act(async () => { await parked.result.current.discardWithApproval(id, { sessionId: 's2', approvedBy: 'manager' }); });
    expect(await drafts()).toMatchObject([{ id, discarded: { sessionId: 's2', approvedBy: 'manager' } }]);
  });
});
