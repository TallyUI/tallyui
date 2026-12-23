import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import { paymentMethodOf, type PaymentMethodDescriptor, type ServerTerminalClient } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { createOrderBuilder } from '../order';
import { liveRecord, orderDraftSchema, parkedOrderSummaries$, writeOrderDraft } from '../order/order-drafts';
import { createServerTerminalDriver } from '../payment-driver/server-terminal-driver';
import { finalizeOrder, posOrderCollection, type PosOrder } from '../pos-order';
import { countEachSaleOnce, deriveExpected, parkedLedgerRows, paymentLedgerRows } from '../register/expected';
import { registerFactsLogger } from '../register/facts';
import type { RegisterSessionCollection } from '../register/session-store';
import { readFresh } from '../rxdb';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { COUPONS_NEED_CONNECTION } from './discount-codes';
import { createStorePricedDiscountCodes } from './store-priced-discount-codes';
import { useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const session = { id: 's1', sessions: {} as RegisterSessionCollection };
const capabilities = { orderCreate: 12 };
const live = { sessionId: 's1', registerId: 'register-1', at: '2026-12-17T10:00:00.000Z' };
const loading = { drafts: undefined, orders: undefined, session: undefined };
const serverMethod: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'terminal', capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
const authorized = { ok: true, paymentIntentId: 'pi_1', state: 'authorized' } as const;
type Options = Partial<Parameters<typeof useSale>[1]>;

describe('useSale autosave without a payment', () => {
  let db: RxDatabase;
  const entries: LogEntry[] = [];
  beforeEach(async () => {
    db = await createRxDatabase({ name: `legless${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
    entries.length = 0;
    registerFactsLogger.addSink({ id: 'legless-test', levels: ['info'], write: (entry) => entries.push(entry) });
  });
  afterEach(async () => {
    registerFactsLogger.removeSink('legless-test');
    cleanup();
    await db.remove();
  });
  function renderSale(initialProps: Options = {}) {
    return renderHook((overrides: Options) => useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier@store.test',
      capabilities, session, drafts: db.pos_drafts, orders: db.pos_orders, ...overrides,
    }), { initialProps, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
  }
  type Result = ReturnType<typeof renderSale>['result'];
  const data = async (id: string) => (await db.pos_drafts.findOne(id).exec())?.toJSON().data;
  const summaries = () => firstValueFrom(parkedOrderSummaries$(db.pos_drafts));
  const flush = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); };

  function add(result: Result, name = 'Item') {
    act(() => { expect(result.current.addCustomLine({ name, priceMinor: 1000, taxStatus: 'none' })).toHaveProperty('id'); });
  }
  async function savedCart() {
    const sale = renderSale();
    add(sale.result);
    const { id } = sale.result.current.order;
    await waitFor(async () => expect(liveRecord(await data(id))).toMatchObject({ sessionId: 's1', registerId: 'register-1' }));
    return sale;
  }
  function item(amount = 1000) {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount, currency: 'EUR' } });
    return builder;
  }
  function holdWrite() {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const upsert = db.pos_drafts.upsert.bind(db.pos_drafts);
    const writes = vi.spyOn(db.pos_drafts, 'upsert').mockImplementationOnce(async draft => {
      await gate;
      return upsert(draft);
    });
    return { writes, release };
  }

  it('G1: restores the same cart and prices after restart without a notice or parked row', async () => {
    const first = await savedCart();
    const { id, lineItems, totalMinor, display, createdAt } = first.result.current.order;
    first.unmount();
    await flush(); // a new createdAt would now differ
    const { result } = renderSale();
    await waitFor(() => expect(result.current.order.id).toBe(id));
    expect(result.current.order).toMatchObject({ lineItems, totalMinor, display, createdAt, payments: [] });
    expect(result.current.restored).toBeNull();
    expect(result.current.demoted).toEqual([]);
    expect(entries.map(entry => entry.data?.context).filter(context => (context as { type: string }).type === 'register.sale-restored'))
      .toEqual([{ type: 'register.sale-restored', sessionId: 's1', registerId: 'register-1', orderId: id, outcome: 'restored' }]);
    expect(await summaries()).toEqual([]);
  });

  it.each(['fees', 'shipping'] as const)('G2: restores a cart containing only %s', async field => {
    const first = renderSale();
    const charge = { name: 'Charge', amountMinor: 350 };
    act(() => {
      const sale = first.result.current;
      expect(field === 'fees' ? sale.addFee(charge) : sale.addShipping(charge)).toHaveProperty('id');
    });
    const order = first.result.current.order;
    await waitFor(async () => expect(liveRecord(await data(order.id))).toBeDefined());
    first.unmount();
    const { result } = renderSale();
    await waitFor(() => expect(result.current.order.id).toBe(order.id));
    expect(result.current.order[field]).toEqual(order[field]);
    expect(result.current.order.totalMinor).toBe(350);
  });

  it.each(['blank', 'customer', 'note'])('G3: leaves no draft for a %s cart and restarts empty', async kind => {
    const first = renderSale();
    if (kind === 'customer') act(() => first.result.current.setCustomer({ id: 'c1', name: 'Alice' }));
    if (kind === 'note') act(() => first.result.current.setNote('Keep cold'));
    await flush();
    expect(await db.pos_drafts.find().exec()).toEqual([]);
    first.unmount();
    const { result } = renderSale();
    await flush();
    expect(result.current.order).toMatchObject({ lineItems: [], customer: null, note: '', payments: [] });
  });

  it('G4: removing the last line removes the draft', async () => {
    const { result } = await savedCart();
    const { id, lineItems } = result.current.order;
    act(() => result.current.remove(lineItems[0].id));
    await waitFor(async () => expect(await data(id)).toBeUndefined());
  });

  it('G5: emptying the cart cancels a waiting write so the next add survives removal', async () => {
    const { result } = renderSale();
    const { writes, release } = holdWrite();
    add(result);
    await waitFor(() => expect(writes).toHaveBeenCalledOnce());
    add(result, 'Second');
    const { id, lineItems } = result.current.order;
    act(() => { for (const line of lineItems) result.current.remove(line.id); });
    expect(result.current.order.lineItems).toEqual([]);
    add(result, 'New');
    release();
    await flush();
    await waitFor(async () => expect(JSON.parse(await data(id))).toMatchObject({ lineItems: [{ name: 'New' }], payments: [], live: { sessionId: 's1' } }));
  });

  it('G6: a held write followed by 30 adds needs at most two more writes and saves all 31 lines', async () => {
    const { result } = renderSale();
    const { writes, release } = holdWrite();
    add(result);
    await waitFor(() => expect(writes).toHaveBeenCalledOnce());
    for (let i = 1; i <= 30; i++) add(result, `Item ${i}`);
    const { id, lineItems } = result.current.order;
    expect(lineItems).toHaveLength(31);
    release();
    await waitFor(async () => expect(JSON.parse(await data(id)).lineItems).toEqual(lineItems));
    expect(writes.mock.calls.length).toBeLessThanOrEqual(3);
    expect(JSON.parse(writes.mock.calls.at(-1)![0].data).lineItems).toEqual(lineItems);
  });

  it('G7: a cash leg replaces the unpaid draft and restores with a notice', async () => {
    const { result, unmount } = await savedCart();
    act(() => { result.current.startTender('cash'); });
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toEqual(expect.any(String)); });
    const { id, payments } = result.current.order;
    await waitFor(async () => expect(JSON.parse(await data(id)).payments).toEqual(payments));
    unmount();
    const second = renderSale();
    await waitFor(() => expect(second.result.current.restored).toEqual({ at: expect.any(String) }));
    expect(second.result.current.order).toMatchObject({ id, payments });
  });

  it('G8: removing the last pending manual leg keeps the line live without a payment', async () => {
    const { result } = await savedCart();
    const { id } = result.current.order;
    const lineItems = JSON.parse(await data(id)).lineItems;
    expect(lineItems).toMatchObject([{ name: 'Item' }]);
    let leg!: string | null;
    act(() => { leg = result.current.addTender({ method: 'external', status: 'pending', captureMode: 'manual', amountMinor: 500 }); });
    await waitFor(async () => expect(JSON.parse(await data(id)).payments).toMatchObject([{ id: leg, status: 'pending' }]));
    act(() => { result.current.removeTender(leg!); });
    await waitFor(async () => {
      const saved = JSON.parse(await data(id));
      expect(saved).toMatchObject({ live: { sessionId: 's1' }, payments: [] });
      expect(saved.lineItems).toStrictEqual(lineItems);
    });
  });

  it('G9: deletes a stored zero-total sale’s draft without restoring it', async () => {
    const order = item(0).getSnapshot();
    await writeOrderDraft(db.pos_drafts, order, undefined, { live });
    const stored = finalizeOrder(order, { capabilities });
    await db.pos_orders.insert({ ...stored, id: order.id });
    const { result } = renderSale();
    await waitFor(async () => expect(await data(order.id)).toBeUndefined());
    expect(result.current.order.id).not.toBe(order.id);
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [] });
    expect(result.current.restored).toBeNull();
    expect(result.current.demoted).toEqual([]);
  });

  it.each(['closeSale', 'newSale', 'park', 'switchSale'] as const)('G10: %s leaves no old live draft', async action => {
    const { result } = await savedCart();
    const { id } = result.current.order;
    await act(async () => {
      if (action === 'newSale') result.current.newSale();
      else if (action === 'switchSale') expect(await result.current.switchSale(null)).toBeNull();
      else expect(await result.current[action]()).toBeNull();
    });
    expect(result.current.order.id).not.toBe(id);
    if (action === 'park' || action === 'switchSale') {
      expect(await summaries()).toMatchObject([{ id }]);
      expect(JSON.parse(await data(id))).not.toHaveProperty('live');
    } else {
      await waitFor(async () => expect(await data(id)).toBeUndefined());
      expect(await summaries()).toEqual([]);
    }
  });

  it('G11: a line added during the scan stays on screen and the old cart becomes Unfinished', async () => {
    const id = await writeOrderDraft(db.pos_drafts, item().getSnapshot(), undefined, { live });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const storage = db.pos_drafts.storageInstance;
    const query = storage.query.bind(storage);
    const read = vi.spyOn(storage, 'query').mockImplementationOnce(async prepared => {
      const rows = await query(prepared);
      await gate;
      return rows;
    });
    const { result } = renderSale();
    expect(read).toHaveBeenCalledOnce();
    const currentId = result.current.order.id;
    add(result, 'New');
    release();
    await waitFor(() => expect(result.current.demoted).toEqual([{ id, reason: 'not-restored' }]));
    expect(result.current.order).toMatchObject({ id: currentId, lineItems: [{ name: 'New' }] });
    expect(await summaries()).toMatchObject([{ id, unfinished: { sessionId: 's1' } }]);
  });

  it.each([
    ['without orders', { orders: undefined }],
    ['without a session', { session: undefined }],
    ['with autosave off', { autosave: false }],
  ] as const)('G12: writes nothing %s', async (_label, options) => {
    const writes = vi.spyOn(db.pos_drafts, 'upsert');
    add(renderSale(options).result);
    await flush();
    expect(writes).not.toHaveBeenCalled();
    expect(await db.pos_drafts.find().exec()).toEqual([]);
  });

  it('G13: a live cart without a payment adds no ledger rows and leaves the session figures unchanged', async () => {
    const builder = item();
    builder.addPayment({ method: 'cash', amountMinor: 1000, sessionId: session.id, takenAt: live.at });
    const stored = finalizeOrder(builder.getSnapshot(), { capabilities });
    await db.pos_orders.insert({ ...stored, sessionId: session.id });
    const orders = await readFresh<PosOrder>(db.pos_orders, { selector: { sessionId: session.id } });
    async function figures() {
      const drafts = await readFresh<{ id: string; data: string }>(db.pos_drafts, { selector: {} });
      const counted = countEachSaleOnce({ sessionId: session.id, orders, drafts, currency: 'EUR', liveLegs: [], liveRoundings: [] });
      const extra = parkedLedgerRows(counted.drafts);
      expect(extra).toEqual([]);
      return deriveExpected({ session: { id: session.id, countedFloatMinor: 0 }, movements: [], ledgerRowsBySession: [...paymentLedgerRows(orders), ...extra] });
    }
    const before = await figures();
    expect(before.cash).toBe(1000);
    await writeOrderDraft(db.pos_drafts, item().getSnapshot(), undefined, { live });
    expect(await figures()).toEqual(before);
  });

  it('G14: writes all three cash legs in order while the first payment write is held', async () => {
    const { result } = await savedCart();
    const { writes, release } = holdWrite();
    const cash = { method: 'cash', amountMinor: 300 } as const;
    act(() => {
      result.current.startTender('cash');
      expect(result.current.addTender(cash)).toEqual(expect.any(String));
    });
    await waitFor(() => expect(writes).toHaveBeenCalledOnce());
    act(() => { expect(result.current.addTender(cash)).toEqual(expect.any(String)); });
    act(() => { expect(result.current.addTender(cash)).toEqual(expect.any(String)); });
    release();
    const { id, payments } = result.current.order;
    await waitFor(async () => expect(JSON.parse(await data(id)).payments).toEqual(payments));
    expect(writes).toHaveBeenCalledTimes(3);
    expect(writes.mock.calls.map(([draft]) => JSON.parse(draft.data).payments.length)).toEqual([1, 2, 3]);
  });

  async function terminal(result: Result) {
    const client = {
      collect: vi.fn<ServerTerminalClient['collect']>().mockResolvedValue(authorized),
      status: vi.fn<ServerTerminalClient['status']>(), cancel: vi.fn<ServerTerminalClient['cancel']>(),
    };
    const driver = createServerTerminalDriver({ provider: 'stripe_terminal', client, pollMs: 0 });
    await driver.connect!({ id: 'reader', label: 'Reader', transport: 'network' }, null);
    return { client, collect: (amountMinor = 1000) => result.current.collectTerminalLeg({ driver, method: serverMethod, transport: 'network', amountMinor }) };
  }

  it('G15: the terminal sees the pending leg in the previously unpaid draft before collect', async () => {
    const { result } = await savedCart();
    const saleId = result.current.order.id;
    const { client, collect } = await terminal(result);
    let saved: string | undefined;
    client.collect.mockImplementationOnce(async () => {
      saved = await data(saleId);
      return authorized;
    });
    await act(async () => { expect((await collect()).outcome).toBe('captured'); });
    expect(client.collect).toHaveBeenCalledOnce();
    expect(liveRecord(saved)).toMatchObject({ sessionId: 's1', registerId: 'register-1' });
    const { payments } = JSON.parse(saved!);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ id: client.collect.mock.calls[0][0].clientPaymentId, status: 'pending', captureMode: 'server', amountMinor: 1000 });
    expect(payments[0]).not.toHaveProperty('paymentIntentId');
  });

  it('G16: saves an existing line when drafts, orders and session arrive', async () => {
    const { result, rerender } = renderSale(loading);
    add(result);
    const { id } = result.current.order;
    rerender({ drafts: db.pos_drafts, orders: db.pos_orders, session });
    await waitFor(async () => expect(JSON.parse(await data(id))).toMatchObject({ lineItems: [{ name: 'Item' }], live: { sessionId: 's1' }, payments: [] }));
  });

  it('G17: restores a saved cart when drafts, orders and session arrive on an empty cart', async () => {
    const id = await writeOrderDraft(db.pos_drafts, item().getSnapshot(), undefined, { live });
    const { result, rerender } = renderSale(loading);
    expect(result.current.order.lineItems).toEqual([]);
    rerender({ drafts: db.pos_drafts, orders: db.pos_orders, session });
    await waitFor(() => expect(result.current.order).toMatchObject({ id, lineItems: [{ name: 'Item' }], payments: [] }));
    expect(result.current.restored).toBeNull();
  });

  it('G18: skips a waiting cart write while the sale is being parked', async () => {
    const { result } = renderSale();
    const { writes, release } = holdWrite();
    add(result);
    await waitFor(() => expect(writes).toHaveBeenCalledOnce());
    add(result, 'Second');
    const { id, lineItems } = result.current.order;
    expect(lineItems).toHaveLength(2);
    await act(async () => {
      const parking = result.current.park();
      release();
      expect(await parking).toBeNull();
    });
    expect(writes).toHaveBeenCalledTimes(2);
    const parked = JSON.parse(await data(id));
    expect(parked.lineItems).toEqual(lineItems);
    expect(parked).not.toHaveProperty('live');
  });

  it('G19: saves the kept coupons as stale when re-pricing stops after the last payment is removed', async () => {
    const discountCodes = createStorePricedDiscountCodes({
      price: async (codes, sale) => ({
        priced: new Map(codes.map(code => [code, { couponId: `id-${code}`, lines: [{ lineId: sale.order.lineItems[0].id, amountMinor: 100 }] }])),
      }),
    });
    const { result } = renderSale({ discountCodes, capabilities: { ...capabilities, coupons: true } });
    add(result);
    await act(async () => { expect(await result.current.applyCoupon('a')).toBeNull(); });
    act(() => { result.current.addTender({ method: 'external', status: 'pending', captureMode: 'manual', amountMinor: 500 }); });
    const { id, coupons, payments } = result.current.order;
    expect(coupons).toMatchObject([{ code: 'a', discountMinor: 100 }]);
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    vi.spyOn(discountCodes, 'find').mockResolvedValue({ refusal: COUPONS_NEED_CONNECTION, transient: true });
    act(() => { result.current.removeTender(payments[0].id); });
    await waitFor(() => expect(result.current.error).toBe(`${COUPONS_NEED_CONNECTION}. The total of this sale was €9.00 when it was parked. It is now €10.00.`));
    expect(result.current.order.coupons).toBeUndefined();
    await waitFor(async () => {
      const saved = JSON.parse(await data(id));
      expect(saved).toMatchObject({ live: { sessionId: 's1' }, lineItems: [{ name: 'Item' }], payments: [], couponPricesStale: true });
      expect(saved.coupons).toEqual(coupons);
    });
  });

  it('G20: a payment added and removed while an unpaid write waits does not come back after a reload', async () => {
    const { result, unmount } = renderSale();
    const { writes, release } = holdWrite();
    add(result);
    await waitFor(() => expect(writes).toHaveBeenCalledOnce());
    add(result, 'Second');
    act(() => { result.current.addTender({ method: 'external', status: 'pending', captureMode: 'manual', amountMinor: 500 }); });
    const { id, lineItems, payments } = result.current.order;
    expect(lineItems).toHaveLength(2);
    act(() => { result.current.removeTender(payments[0].id); });
    release();
    await waitFor(async () => {
      const saved = JSON.parse(await data(id));
      expect(saved.lineItems).toEqual(lineItems);
      expect(saved.payments).toEqual([]);
    });
    expect(writes).toHaveBeenCalledTimes(3);
    expect(JSON.parse(writes.mock.calls[1][0].data).payments).toEqual(payments);
    unmount();
    const second = renderSale();
    await waitFor(() => expect(second.result.current.order.id).toBe(id));
    expect(second.result.current.order).toMatchObject({ lineItems, payments: [] });
    expect(second.result.current.restored).toBeNull();
  });

  it('G21: a cart still on screen is saved again under the next session', async () => {
    const { result, rerender } = await savedCart();
    const { id, lineItems } = result.current.order;
    rerender({ session: undefined });
    await flush();
    expect(await data(id)).toBeUndefined();
    rerender({ session: { ...session, id: 's2' } });
    await waitFor(async () => expect(liveRecord(await data(id))).toMatchObject({ sessionId: 's2' }));
    expect(result.current.order).toMatchObject({ id, lineItems });
    expect(result.current.demoted).toEqual([]);
  });

  it('G22: a change of session alone saves the cart under the new session', async () => {
    const { result, rerender } = await savedCart();
    const { id } = result.current.order;
    rerender({ session: { ...session, id: 's2' } });
    await waitFor(async () => expect(liveRecord(await data(id))).toMatchObject({ sessionId: 's2' }));
  });
});
