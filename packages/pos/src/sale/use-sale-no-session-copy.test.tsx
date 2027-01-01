import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import { createOrderBuilder, type Payment } from '../order';
import { liveRecord, openRecord, orderDraftSchema, parkedOrderSummaries$, stampDiscarded } from '../order/order-drafts';
import { posOrderCollection, type PosOrder } from '../pos-order';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { endCompletionHold, markLeft, paymentMadeFrom, registerCompletion, unmarkLeft } from './mounted-sales';
import { useSale } from './use-sale';

// #2898: a new sale that holds a payment while no register session is open. Nothing stored it, so cash could be in the drawer with no record.
const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const session = { id: 's1', sessions: {} as RegisterSessionCollection };
const off = { session: undefined };
const item = { name: 'Item', priceMinor: 1000, taxStatus: 'none' } as const;
const cash = { method: 'cash', status: 'captured', amountMinor: 1000 } as const;
const pendingCard = { method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', amountMinor: 1000 } as const;
const readerCard = { ...pendingCard, captureMode: 'device' } as const;
type Options = Partial<Parameters<typeof useSale>[1]>;

describe('useSale: a new sale with a payment and no session (#2898)', () => {
  let db: RxDatabase;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `nosession${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  });
  afterEach(async () => {
    cleanup();
    await db.remove();
  });
  const renderSale = (initialProps: Options = {}) => renderHook((overrides: Options) => useSale(pricing, {
    registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 }, session, drafts: db.pos_drafts, orders: db.pos_orders, ...overrides,
  }), { initialProps, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
  type Till = ReturnType<typeof renderSale>;
  const pause = (ms = 60) => act(async () => { await new Promise(done => setTimeout(done, ms)); });
  /** The page is loaded again: nothing of the first till is left but what it stored. */
  const reload = async (till: Till, props: Options = off) => {
    await act(async () => { till.unmount(); });
    await pause();
    return renderSale(props);
  };
  const pay = async (till: Till, leg: object = cash) => {
    act(() => { till.result.current.addCustomLine(item); });
    act(() => { till.result.current.addTender(leg as never); });
    await pause();
    return till.result.current.order.id;
  };
  const resume = async (till: Till, id: string) => {
    let answer: string | null = 'not answered';
    await act(async () => { answer = await till.result.current.resume(id); });
    return answer;
  };
  const complete = (till: Till) => act(async () => { await till.result.current.complete(); });
  const stored = async () => (await db.pos_drafts.find().exec()).map(doc => doc.toJSON().data as string);
  const summaries = () => firstValueFrom(parkedOrderSummaries$(db.pos_drafts));
  const save = async (order: PosOrder) => { await db.pos_orders.insert(order as never); };
  const failing = async () => { throw new Error('disk'); };

  it('NSC1 cash taken, page loaded again: on the parked list with its payment', async () => {
    const first = renderSale(off), id = await pay(first);
    const till = await reload(first);
    expect(await summaries()).toMatchObject([{ id, paidMinor: 1000 }]);
    expect(await resume(till, id)).toBeNull();
    expect(till.result.current.order.payments).toMatchObject([{ method: 'cash', amountMinor: 1000, status: 'captured', noSessionRegisterId: 'register-1' }]);
  });

  it('NSC2 cash taken, the save fails, page loaded again: on the parked list, and the till says so', async () => {
    const first = renderSale({ ...off, onSaleCompleted: failing }), id = await pay(first);
    await complete(first);
    expect(first.result.current.error).toContain('disk');
    const till = await reload(first);
    expect(await summaries()).toMatchObject([{ id, paidMinor: 1000 }]);
    await waitFor(() => expect(till.result.current.demoted).toEqual([{ id, reason: 'not-restored' }]));
    expect(till.result.current).toMatchObject({ restored: null, order: { lineItems: [], payments: [] } });
  });

  it.each([['NSC3', 'a server card', pendingCard, 'not-restored'], ['NSC4', 'a card reader', readerCard, 'card-payment']] as const)(
    '%s a payment in motion on %s is kept too', async (_row, _label, leg, reason) => {
      const first = renderSale(off), id = await pay(first, leg);
      const till = await reload(first);
      expect(await summaries()).toMatchObject([{ id }]);
      await waitFor(() => expect(till.result.current.demoted).toEqual([{ id, reason }]));
    });

  it('NSC5 the copy is an open parked copy that names its cashier, as a parked sale does, and no session', async () => {
    const first = renderSale(off);
    await pay(first);
    const [copy] = await stored();
    expect(openRecord(copy)).toEqual({ at: expect.any(String) });
    expect(liveRecord(copy)).toBeUndefined();
    expect(JSON.parse(copy!)).toMatchObject({ parkedBy: 'cashier@store.test' }); // without it every cashier's list shows the sale
    expect(await summaries()).toEqual([]); // open in this till: not on its own parked list
  });

  it('NSC6 a finished sale leaves no copy and no notice', async () => {
    const first = renderSale({ ...off, onSaleCompleted: save });
    await pay(first);
    expect(await stored()).toHaveLength(1);
    await complete(first);
    await pause();
    expect(first.result.current.stage.kind).toBe('receipt');
    expect(await stored()).toEqual([]);
    const till = await reload(first);
    await pause(200);
    expect(till.result.current.demoted).toEqual([]);
  });

  it('NSC7 finished, but the till stopped before it removed the copy: no sale to resume, one order', async () => {
    const first = renderSale({ ...off, onSaleCompleted: save }), id = await pay(first);
    const copy = (await db.pos_drafts.findOne(id).exec())!.toMutableJSON();
    await complete(first);
    await pause();
    await act(async () => { first.unmount(); });
    await pause();
    // As a restart finds it: the copy is stored, and the page remembers nothing.
    await db.pos_drafts.insert(copy);
    unmarkLeft(db.pos_drafts, id);
    paymentMadeFrom.clear();
    const till = renderSale({ ...off, onSaleCompleted: save });
    await waitFor(async () => expect(await stored()).toEqual([]));
    await pause(200);
    expect(await summaries()).toEqual([]);
    expect(await resume(till, id)).not.toBeNull();
    expect(till.result.current).toMatchObject({ demoted: [], order: { lineItems: [], payments: [] } });
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('NSC8 without `orders` nothing is stored: a finished copy could be saved as a second order', async () => {
    const first = renderSale({ ...off, orders: undefined });
    await pay(first);
    expect(await stored()).toEqual([]);
  });

  it('NSC9 an empty, an unpaid and an autosave-off sale store nothing', async () => {
    const first = renderSale(off);
    act(() => { first.result.current.addCustomLine(item); });
    await pause();
    expect(await stored()).toEqual([]);
    await act(async () => { first.unmount(); });
    const second = renderSale({ ...off, autosave: false });
    await pay(second);
    expect(await stored()).toEqual([]);
  });

  it('NSC10 the sale after one sold in a session that has closed is kept', async () => {
    const till = renderSale({ onSaleCompleted: save });
    await pay(till);
    await complete(till);
    act(() => { till.result.current.newSale(); });
    await pause();
    expect(await stored()).toEqual([]);
    await act(async () => { till.rerender({ ...off, onSaleCompleted: failing }); });
    const id = await pay(till);
    await complete(till);
    await reload(till);
    expect(await summaries()).toMatchObject([{ id, paidMinor: 1000 }]);
  });

  it('NSC11 the second sale without a session is kept as the first was', async () => {
    const till = renderSale({ ...off, onSaleCompleted: save });
    await pay(till);
    await complete(till);
    act(() => { till.result.current.newSale(); });
    await pause();
    const id = await pay(till);
    await reload(till);
    expect(await summaries()).toMatchObject([{ id, paidMinor: 1000 }]);
  });

  it('NSC12 a store order opened without a session is kept once it holds a payment', async () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext, storeOrder: { id: '41', revision: '1' } });
    builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 1000, currency: 'EUR' } });
    const order = builder.getSnapshot(), till = renderSale(off);
    act(() => { expect(till.result.current.openStoreOrder(order)).toBeNull(); });
    act(() => { till.result.current.addTender(cash as never); });
    await pause();
    await reload(till);
    expect(await summaries()).toMatchObject([{ id: order.id, paidMinor: 1000 }]);
  });

  it('NSC13 a session opens after the payment: the copy becomes that session\'s, the payment stays taken without one', async () => {
    const till = renderSale(off);
    await pay(till);
    await act(async () => { till.rerender({ session }); });
    await pause();
    const [copy] = await stored(), [leg] = JSON.parse(copy!).payments as Payment[];
    expect(liveRecord(copy)).toMatchObject({ sessionId: 's1', registerId: 'register-1' });
    expect(openRecord(copy)).toBeUndefined();
    expect(leg).toMatchObject({ noSessionRegisterId: 'register-1' });
    expect(leg!.sessionId).toBeUndefined();
  });

  it('NSC14 resumed and finished after the reload: one order, no copy', async () => {
    const first = renderSale(off), id = await pay(first);
    const till = await reload(first, { ...off, onSaleCompleted: save });
    expect(await resume(till, id)).toBeNull();
    await complete(till);
    await pause();
    expect((await db.pos_orders.find().exec()).map(doc => doc.toJSON())).toMatchObject([{ totalMinor: 1000, payments: [{ amountMinor: 1000 }] }]);
    expect(await stored()).toEqual([]);
  });

  it('NSC15 resumed and its cash cancelled after the reload: the next sale leaves no copy', async () => {
    const first = renderSale(off), id = await pay(first);
    const till = await reload(first);
    expect(await resume(till, id)).toBeNull();
    await act(async () => { await till.result.current.voidTender(till.result.current.order.payments[0]!.id); });
    act(() => { till.result.current.newSale(); });
    await pause();
    expect(await stored()).toEqual([]);
  });

  it('NSC16 the notice does not come back within one page load', async () => {
    const first = renderSale(off), id = await pay(first);
    let till = await reload(first);
    await waitFor(() => expect(till.result.current.demoted).toEqual([{ id, reason: 'not-restored' }]));
    act(() => { till.result.current.dismissDemoted(); });
    till = await reload(till); // another screen and back, in the same page
    await pause(200);
    expect(till.result.current.demoted).toEqual([]);
    expect(await summaries()).toMatchObject([{ id }]);
  });

  it('NSC17 a till with a session names such a copy too, once', async () => {
    const first = renderSale(off), id = await pay(first);
    const till = await reload(first, {});
    await waitFor(() => expect(till.result.current.demoted).toEqual([{ id, reason: 'not-restored' }]));
    await pause(200);
    expect(till.result.current).toMatchObject({ restored: null, demoted: [{ id }] });
    expect(openRecord((await stored())[0])).toBeTruthy();
  });

  it('NSC18 a sale the cashier parked is not named', async () => {
    const first = renderSale(off);
    act(() => { first.result.current.addCustomLine(item); });
    await act(async () => { await first.result.current.park(); });
    await pause();
    const till = await reload(first);
    await pause(200);
    expect(await summaries()).toHaveLength(1);
    expect(till.result.current.demoted).toEqual([]);
  });

  it('NSC19 a copy resumed before the start-up check is done is not named', async () => {
    const first = renderSale(off), id = await pay(first);
    await act(async () => { first.unmount(); });
    await pause();
    // The check reads past the RxDB query cache (readFresh), so its storage read is the one to hold.
    const store = db.pos_orders.storageInstance, query = store.query.bind(store);
    let go = () => {}, held = 0;
    const wait = new Promise<void>(done => { go = done; });
    vi.spyOn(store, 'query').mockImplementationOnce(async (asked) => { held += 1; await wait; return query(asked); });
    const till = renderSale(off);
    await pause();
    expect(held).toBe(1);
    const answer = resume(till, id);
    go();
    expect(await answer).toBeNull();
    await pause(200);
    expect(till.result.current.order.id).toBe(id);
    expect(till.result.current.demoted).toEqual([]);
    vi.restoreAllMocks();
  });

  /** Holds the next storage reads of the orders, one after another: `release[0]()` lets the first go. */
  const holdReads = (count: number) => {
    const store = db.pos_orders.storageInstance, query = store.query.bind(store), release: (() => void)[] = [], seen: number[] = [];
    const spy = vi.spyOn(store, 'query');
    for (let n = 0; n < count; n += 1) {
      const wait = new Promise<void>(done => { release.push(done); });
      spy.mockImplementationOnce(async (asked) => { seen.push(n); await wait; return query(asked); });
    }
    return { release, seen };
  };

  it('NSC21 the start-up check waits for a slow resume of the copy before it names it', async () => {
    const first = renderSale(off), id = await pay(first);
    await act(async () => { first.unmount(); });
    await pause();
    const { release, seen } = holdReads(2);
    const till = renderSale(off);
    await pause();
    expect(seen).toEqual([0]);
    let answer: Promise<string | null> | undefined;
    await act(async () => { answer = till.result.current.resume(id); await new Promise(done => setTimeout(done, 60)); });
    expect(seen).toEqual([0, 1]);
    release[0]!();
    await pause(200);
    expect(till.result.current.demoted).toEqual([]);
    release[1]!();
    await act(async () => { expect(await answer).toBeNull(); });
    await pause(200);
    expect(till.result.current).toMatchObject({ demoted: [], order: { id } });
    vi.restoreAllMocks();
  });

  it.each([
    ['NSC22', 'discarded', async (id: string) => {
      const doc = (await db.pos_drafts.findOne(id).exec())!;
      await doc.incrementalPatch({ data: stampDiscarded(doc.toJSON().data, { at: '2026-08-21T10:00:00.000Z', sessionId: 's1', approvedBy: 'manager@store.test' } as never) });
    }],
    ['NSC23', 'left for good', async (id: string) => { markLeft(db.pos_drafts, id); }],
    ['NSC24', 'being finished', async (id: string) => { registerCompletion(id, db, new Promise<void>(() => {})); }],
    ['NSC25', 'removed', async (id: string) => { await (await db.pos_drafts.findOne(id).exec())!.remove(); }],
  ] as const)('%s a copy that is %s while the start-up check runs is not named', async (_id, _what, change) => {
    const first = renderSale(off), id = await pay(first);
    await act(async () => { first.unmount(); });
    await pause();
    const { release, seen } = holdReads(1);
    const till = renderSale(off);
    await pause();
    expect(seen).toEqual([0]);
    await act(async () => { await change(id); });
    release[0]!();
    await pause(200);
    expect(till.result.current.demoted).toEqual([]);
    vi.restoreAllMocks();
    unmarkLeft(db.pos_drafts, id);
    endCompletionHold(id, db);
  });

  it('NSC20 a payment taken while `orders` is still loading is kept once it is there', async () => {
    const till = renderSale({ ...off, orders: null }), id = await pay(till);
    expect(await stored()).toEqual([]);
    await act(async () => { till.rerender(off); });
    await pause();
    await reload(till);
    expect(await summaries()).toMatchObject([{ id, paidMinor: 1000 }]);
  });

  // #3645 item 2, a named limit: `drafts` coming back is not a change of a sale that holds a payment, with or without a session.
  it.each([['NSC26', 'no session', off], ['NSC27', 'a session', {}]] as const)(
    '%s with %s, a payment taken while `drafts` is missing is stored at the next change of the sale, not before', async (_row, _label, props) => {
      const till = renderSale({ ...props, drafts: undefined, onSaleCompleted: failing }), id = await pay(till);
      await act(async () => { till.rerender({ ...props, onSaleCompleted: failing }); });
      await pause(200);
      expect(await stored()).toEqual([]);
      await complete(till); // the save fails: the sale and its cash stay in the till
      expect(till.result.current.error).toContain('disk');
      await pause();
      expect((await stored()).map(data => JSON.parse(data))).toMatchObject([{ id, payments: [{ method: 'cash', amountMinor: 1000 }] }]);
    });

  // #3645 item 3, a named limit: the copy is the live copy of a session that is over.
  it('NSC28 a session opens and closes during the sale: after a page load no list names the copy until the next session opens', async () => {
    const first = renderSale(off), id = await pay(first);
    await act(async () => { first.rerender({ session }); });
    await pause();
    await act(async () => { first.rerender(off); });
    await pause();
    const till = await reload(first);
    await pause(200);
    expect(await summaries()).toEqual([]);
    expect(till.result.current).toMatchObject({ demoted: [], restored: null, order: { payments: [] } });
    expect((await stored()).map(data => JSON.parse(data))).toMatchObject([{ id, payments: [{ amountMinor: 1000, noSessionRegisterId: 'register-1' }] }]);
    await act(async () => { till.rerender({ session: { ...session, id: 's2' } }); });
    await waitFor(() => expect(till.result.current.demoted).toEqual([{ id, reason: 'other-session' }]));
    expect(await summaries()).toMatchObject([{ id, paidMinor: 1000 }]);
  });

  // #3645 item 4: the first payment of a new sale need not be captured.
  it.each([['NSC29', 'authorized'], ['NSC30', 'failed'], ['NSC31', 'cancelled']] as const)(
    '%s a first payment that is %s keeps the sale', async (_row, status) => {
      const first = renderSale(off), id = await pay(first, { ...pendingCard, status });
      expect(first.result.current.order.payments).toMatchObject([{ status }]);
      const till = await reload(first);
      await waitFor(() => expect(till.result.current.demoted).toEqual([{ id, reason: 'not-restored' }]));
      expect(await summaries()).toMatchObject([{ id, paidMinor: 0 }]);
    });
});
