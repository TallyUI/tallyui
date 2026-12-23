import { Activity, type ReactNode } from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { uuidv7 } from '../pos-order/uuidv7';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { createSimulatedDriver } from '../payment-driver';
import { createTaxContext, TaxProvider } from '../tax';
import { DISCARD_PAY_BACK_DONE, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_PAID, useSale } from './use-sale';

// A refused order O is reopened under its own id; the order S that finishes it is stored with O's id as `saleId`.
// Two copies of one reopened sale must not both finish.
const FINISHED = 'This sale was already finished as another order, which holds its payment. This copy was cleared.';
const FINISHED_PAID = 'This sale was already finished as another order. Give back the payment taken here, then park this sale and resume it to clear it.';

const currency = 'GBP', capabilities = { orderCreate: 12 }, registerId = 'register-1', sessionId = 'session-1';
const taxProps = { pricesIncludeTax: false, ratesPpm: { default: 200000 } };
const taxContext = createTaxContext(taxProps);
type Options = Partial<NonNullable<Parameters<typeof useSale>[1]>>;
type Sale = ReturnType<typeof useSale>;
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;

beforeEach(async () => {
  db = await createRxDatabase({ name: `successor${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-23T08:00:00Z', counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

type Code = 'coupon_invalid' | 'total_mismatch' | 'unknown_variant';
/** O: a coupon sale of two lines, paid in full and refused by the store. `holdId`: paid by a card hold under this leg id instead. */
async function refused(code: Code = 'coupon_invalid', method: 'cash' | 'external' = 'cash', holdId?: string): Promise<PosOrder> {
  const builder = createOrderBuilder({ currency, taxContext });
  const lineId = builder.addLine({ productId: 'p1', name: 'Shirt', unitPrice: { amount: 1000, currency }, quantity: 2 });
  builder.addLine({ productId: 'p2', name: 'Bag', unitPrice: { amount: 500, currency } });
  if (code !== 'unknown_variant') builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 120 }] }]]) });
  builder.addPayment({ method, amountMinor: builder.getSnapshot().totalMinor, sessionId,
    ...(holdId !== undefined ? { id: holdId, captureMode: 'server' as const, paymentIntentId: 'pi_hold' } : {}) });
  const order: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities, registerId }), sessionId,
    syncStatus: 'rejected', error: { code, message: 'x' } };
  await db.pos_orders.insert(order);
  return order;
}
type Reopen = { withoutCoupons?: true; gone?: string };
const reopen = (id: string, { withoutCoupons, gone }: Reopen = {}) => reopenRefusedOrder(id, {
  orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, taxContext, capabilities,
  variantGone: (productId) => productId === gone }, withoutCoupons ? { withoutCoupons } : undefined);
const draftIds = async () => (await db.order_drafts.find().exec()).map((row) => row.id);
/** The stored orders that finished sale `id`. */
const finished = async (id: string) => (await db.pos_orders.find().exec()).map((row) => row.toMutableJSON()).filter((row) => row.saleId === id && row.id !== id);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

const wrapper = ({ children }: { children: ReactNode }) => <TaxProvider {...taxProps}>{children}</TaxProvider>;
const saleOptions = (options: Options = {}): NonNullable<Parameters<typeof useSale>[1]> => ({ registerId, cashierRef: 'cashier@store.test', capabilities,
  drafts: db.order_drafts, orders: db.pos_orders, session: { id: sessionId, sessions: db.register_sessions },
  onSaleCompleted: async (order) => { await db.pos_orders.insert(order); }, ...options });
function mount(options: Options = {}) {
  return renderHook(() => useSale({ currency }, saleOptions(options)), { wrapper });
}
type Till = { result: { current: Sale } };
async function resume(till: Till, id: string, expected: string | null = null) {
  let answer: string | null | undefined;
  await act(async () => { answer = await till.result.current.resume(id); });
  expect(answer).toBe(expected);
  if (expected === null) expect(till.result.current.order.id).toBe(id);
}
const complete = (till: Till) => act(async () => { await till.result.current.complete(); });

/** O and S stored, and a second till holding a copy of O: the first till's insert was still running when it closed, so O was reopened again. */
async function copyInCart({ code = 'coupon_invalid', method = 'cash', holdId, copy = {}, options = {}, release = 'after' }:
  { code?: Code; method?: 'cash' | 'external'; holdId?: string; copy?: Reopen; options?: Options; release?: 'before' | 'after' } = {}) {
  const order = await refused(code, method, holdId);
  await reopen(order.id);
  let letIn!: () => void;
  const held = new Promise<void>((resolve) => { letIn = resolve; });
  let stored!: Promise<unknown>;
  const first = mount({ onSaleCompleted: (sale) => (stored = held.then(() => db.pos_orders.insert(sale))) as Promise<void> });
  await resume(first, order.id);
  act(() => { void first.result.current.complete(); });
  await settle();
  expect(stored).toBeDefined();
  first.unmount();
  expect(await reopen(order.id, copy)).toBe(order.id);
  const insertS = async () => { letIn(); await act(async () => { await stored; }); expect(await finished(order.id)).toHaveLength(1); };
  if (release === 'before') await insertS();
  const onSaleCompleted = vi.fn(async (sale: PosOrder) => { await db.pos_orders.insert(sale); });
  const till = mount({ onSaleCompleted, ...options });
  if (release === 'after') { await resume(till, order.id); await insertS(); }
  return { order, till, onSaleCompleted };
}
type Copy = Awaited<ReturnType<typeof copyInCart>>;
async function expectCleared({ order, till, onSaleCompleted }: Copy) {
  await settle();
  expect(await finished(order.id)).toHaveLength(1);
  expect(await draftIds()).toEqual([]);
  expect(onSaleCompleted).not.toHaveBeenCalled();
  expect(till.result.current).toMatchObject({ saving: false, stage: { kind: 'cart' }, order: { lineItems: [], payments: [], totalMinor: 0 } });
  expect(till.result.current.order.id).not.toBe(order.id);
}
/** Takes the rest of a dearer copy on this till. */
async function takeRest(till: Till, method: 'cash' | 'external' = 'cash') {
  const due = till.result.current.order.balanceDueMinor;
  expect(due).toBeGreaterThan(0);
  await act(async () => { await till.result.current.startTender(method); });
  let id!: string;
  act(() => {
    const own = till.result.current.order.payments.find((leg) => leg.reopened !== true);
    id = own?.id ?? till.result.current.addTender({ method, amountMinor: due })!;
  });
  await settle();
  expect(till.result.current.order.payments).toMatchObject([{ reopened: true }, { id, method, amountMinor: due }]);
  expect(till.result.current.order.balanceDueMinor).toBe(0);
  return id;
}

/** A new sale starts, and finishes as an order of its own. */
async function sellNext(till: Till) {
  const before = (await db.pos_orders.find().exec()).length;
  act(() => { expect(till.result.current.addCustomLine({ name: 'Mug', priceMinor: 300 })).toHaveProperty('id'); });
  await act(async () => { await till.result.current.startTender('cash'); });
  act(() => { if (till.result.current.order.balanceDueMinor > 0) till.result.current.addTender({ method: 'cash', amountMinor: till.result.current.order.balanceDueMinor }); });
  await complete(till);
  expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
  expect(await db.pos_orders.find().exec()).toHaveLength(before + 1);
}
/** Every read of the stored orders from here on. */
function ordersAsked() {
  const query = vi.spyOn(db.pos_orders.storageInstance, 'query'), byId = vi.spyOn(db.pos_orders.storageInstance, 'findDocumentsById');
  const find = vi.spyOn(db.pos_orders, 'find'), findOne = vi.spyOn(db.pos_orders, 'findOne');
  return () => query.mock.calls.length + byId.mock.calls.length + find.mock.calls.length + findOne.mock.calls.length;
}
/** An order S that finished sale `saleId`, put straight into the store. */
async function storeSuccessor(saleId: string, id = uuidv7()) {
  const other = await refused();
  const { _deleted, _rev, _meta, _attachments, ...row } = other as PosOrder & Record<string, unknown>;
  await db.pos_orders.insert({ ...row as unknown as PosOrder, id, saleId, commandId: uuidv7() });
  return id;
}

describe('a reopened sale that another order already finished', () => {
  it('the two sentences', () => { expect([SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_PAID]).toEqual([FINISHED, FINISHED_PAID]); });

  it('S1 hidden sale screen, reopened again, both copies used: one finished order', async () => {
    const order = await refused();
    await reopen(order.id);
    const till: Till = { result: { current: undefined! } };
    function Screen() { till.result.current = useSale({ currency }, saleOptions()); return null; }
    const view = (mode: 'visible' | 'hidden') => <TaxProvider {...taxProps}><Activity mode={mode}><Screen /></Activity></TaxProvider>;
    const { rerender } = render(view('visible'));
    await resume(till, order.id);
    rerender(view('hidden'));
    expect(await reopen(order.id)).toBe(order.id);
    rerender(view('visible'));
    await settle();
    await complete(till);
    expect(till.result.current.stage.kind).toBe('receipt');
    act(() => { till.result.current.newSale(); });
    let answer: string | null | undefined;
    await act(async () => { answer = await till.result.current.resume(order.id); });
    await complete(till);
    expect(await finished(order.id)).toHaveLength(1);
    expect(answer).toBe(FINISHED);
    expect(await draftIds()).toEqual([]);
    expect(till.result.current.order).toMatchObject({ lineItems: [], payments: [] });
  });

  it('S2 the first insert ends after the second copy is in the cart: one finished order, the copy cleared', async () => {
    const copy = await copyInCart();
    await complete(copy.till);
    expect(await finished(copy.order.id)).toHaveLength(1);
    expect(copy.till.result.current.error).toBe(FINISHED);
    await expectCleared(copy);
  });

  it.each<Code>(['coupon_invalid', 'total_mismatch', 'unknown_variant'])('S4 %s, the total equals the reopened money: the copy is cleared', async (code) => {
    const copy = await copyInCart({ code });
    expect(copy.till.result.current.order.balanceDueMinor).toBe(0);
    await complete(copy.till);
    expect(await finished(copy.order.id)).toHaveLength(1);
    expect(copy.till.result.current.error).toBe(FINISHED);
    await expectCleared(copy);
  });

  it('S6 the rest taken in cash on the copy: refused, cart and payments as they were', async () => {
    const { order, till, onSaleCompleted } = await copyInCart({ copy: { withoutCoupons: true } });
    await takeRest(till);
    const before = till.result.current.order;
    await complete(till);
    expect(await finished(order.id)).toHaveLength(1);
    expect(till.result.current.error).toBe(FINISHED_PAID);
    expect(till.result.current.order).toEqual(before);
    expect(till.result.current).toMatchObject({ saving: false, stage: { kind: 'tender' } });
    expect(onSaleCompleted).not.toHaveBeenCalled();
  });

  it('S3 the first insert ends before the resume: resume clears the copy', async () => {
    const copy = await copyInCart({ release: 'before' });
    expect(await draftIds()).toEqual([copy.order.id]);
    const empty = copy.till.result.current.order.id;
    await resume(copy.till, copy.order.id, FINISHED);
    expect(copy.till.result.current.order.id).toBe(empty);
    await complete(copy.till);
    await expectCleared(copy);
    await sellNext(copy.till);
  });

  it('S5 a copy cheaper than the reopened cash: cleared, no change figure left', async () => {
    const copy = await copyInCart({ code: 'unknown_variant', copy: { gone: 'p2' } }), { till } = copy;
    act(() => { till.result.current.remove(till.result.current.order.lineItems.find((line) => line.unavailable)!.id); });
    expect(till.result.current.order.paidMinor).toBeGreaterThan(till.result.current.order.totalMinor);
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED);
    await expectCleared(copy);
    expect(till.result.current.order).toMatchObject({ paidMinor: 0, balanceDueMinor: 0, changeDueMinor: 0 });
  });

  it.each(['cash', 'external'] as const)('S7 S8 the way out of a copy with a new %s payment: give it back, park, resume', async (method) => {
    const copy = await copyInCart({ method, copy: { withoutCoupons: true } }), { order, till } = copy;
    const id = await takeRest(till, method);
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED_PAID);
    act(() => { expect(till.result.current.voidTender(id)).toBe(true); });
    act(() => { till.result.current.cancelTender(); });
    await act(async () => { expect(await till.result.current.park()).toBeNull(); });
    expect(await draftIds()).toEqual([order.id]);
    await resume(till, order.id, FINISHED);
    await expectCleared(copy);
    await sellNext(till);
  });

  it('S9 a draft with a new captured payment opens, and complete() refuses it', async () => {
    const { order, till, onSaleCompleted } = await copyInCart({ copy: { withoutCoupons: true } });
    const id = await takeRest(till);
    act(() => { till.result.current.cancelTender(); });
    await act(async () => { expect(await till.result.current.park()).toBeNull(); });
    await resume(till, order.id);
    expect(till.result.current.order.payments).toMatchObject([{ reopened: true }, { id }]);
    const before = till.result.current.order;
    await complete(till);
    expect(till.result.current).toMatchObject({ error: FINISHED_PAID, saving: false, order: before });
    expect(await finished(order.id)).toHaveLength(1);
    expect(onSaleCompleted).not.toHaveBeenCalled();
  });

  it('S10 the reopened card hold was cancelled on the copy, so no payment is live: cleared', async () => {
    const holdId = uuidv7(), copy = await copyInCart({ method: 'external', holdId }), { till } = copy;
    const driver = { ...createSimulatedDriver(), void: vi.fn().mockResolvedValue({ ok: true }) };
    await act(async () => { expect(await till.result.current.cancelReopenedHold({ legId: holdId, driver })).toEqual({ outcome: 'cancelled' }); });
    expect(till.result.current.order.payments).toMatchObject([{ id: holdId, reopened: true, status: 'voided' }]);
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED);
    await expectCleared(copy);
  });

  it.each(['cash', 'external'] as const)('S11 no successor, paid by %s: finishes as one order', async (method) => {
    const order = await refused('coupon_invalid', method);
    await reopen(order.id);
    const till = mount();
    await resume(till, order.id);
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, saving: false, stage: { kind: 'receipt' } });
    expect(await finished(order.id)).toMatchObject([{ totalMinor: order.totalMinor, payments: [{ method, amountMinor: order.totalMinor }] }]);
  });

  it('S12 the successor was itself refused and reopened: finishes', async () => {
    const order = await refused();
    await reopen(order.id);
    const first = mount();
    await resume(first, order.id);
    await complete(first);
    const [successor] = await finished(order.id);
    first.unmount();
    await (await db.pos_orders.findOne(successor.id).exec())!.incrementalPatch({ syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' } });
    await reopen(successor.id);
    const till = mount();
    await resume(till, successor.id);
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    expect(await finished(successor.id)).toHaveLength(1);
    expect(await finished(order.id)).toHaveLength(1);
  });

  it('S12b a stored order whose saleId is its own id is not its own successor', async () => {
    const order = await refused();
    await db.pos_orders.findOne(order.id).exec().then((doc) => doc!.incrementalPatch({ saleId: order.id }));
    await reopen(order.id);
    const till = mount();
    await resume(till, order.id);
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    expect(await finished(order.id)).toHaveLength(1);
  });

  it('S13 the save fails after the order was stored, then Retry: the same order again, and its receipt', async () => {
    const order = await refused();
    await reopen(order.id);
    const handed: string[] = [];
    const till = mount({ onSaleCompleted: async (sale) => {
      handed.push(sale.id);
      if (handed.length > 1) return;
      await db.pos_orders.insert(sale);
      throw new Error('the answer was lost');
    } });
    await resume(till, order.id);
    await complete(till);
    expect(till.result.current.error).toContain('the answer was lost');
    const [stored, ...rest] = await finished(order.id);
    expect(rest).toEqual([]);
    await complete(till);
    expect(handed).toEqual([stored.id, stored.id]);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt', posOrder: { id: stored.id } } });
    expect(await finished(order.id)).toHaveLength(1);
  });

  it('S14 an ordinary sale with an order stored under its id: finishes, the orders are not asked', async () => {
    const onSaleCompleted = vi.fn(async () => {});
    const till = mount({ onSaleCompleted });
    act(() => { expect(till.result.current.addCustomLine({ name: 'Mug', priceMinor: 300 })).toHaveProperty('id'); });
    await storeSuccessor(till.result.current.order.id);
    await act(async () => { await till.result.current.startTender('cash'); });
    act(() => { till.result.current.addTender({ method: 'cash', amountMinor: till.result.current.order.balanceDueMinor }); });
    await settle();
    const asked = ordersAsked();
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    expect(onSaleCompleted).toHaveBeenCalledTimes(1);
    expect(asked()).toBe(0);
  });

  // The product never marks a store order's payment as reopened; the second row is written by hand to hold rule A's storeOrder half.
  it.each([['as the till opens it', {}], ['with a payment marked reopened', { reopened: true as const }]])(
    'S14 a reopened store order %s, with an order stored under its id: finishes, the orders are not asked', async (_name, mark) => {
      const builder = createOrderBuilder({ currency, taxContext,
        storeOrder: { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' } });
      builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency } });
      builder.addPayment({ method: 'external', amountMinor: builder.getSnapshot().totalMinor, reference: 'Cash', storePaymentId: 'p1', locked: true, ...mark });
      const { id } = builder.getSnapshot();
      await writeOrderDraft(db.order_drafts, builder.getSnapshot());
      await storeSuccessor(id);
      const onSaleCompleted = vi.fn(async () => {});
      const till = mount({ onSaleCompleted, capabilities: { orderCreate: 12, orderUpdate: 12 } as Options['capabilities'] });
      const asked = ordersAsked();
      await resume(till, id);
      await complete(till);
      expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
      expect(onSaleCompleted).toHaveBeenCalledTimes(1);
      expect(asked()).toBe(0);
    });

  it('S15 no orders option: finishes as today', async () => {
    const { till, onSaleCompleted } = await copyInCart({ options: { orders: undefined } });
    const asked = ordersAsked();
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    expect(onSaleCompleted).toHaveBeenCalledTimes(1);
    expect(asked()).toBe(0);
  });

  it('S16 a read that fails once in complete(): nothing finalized, then the second press finishes', async () => {
    const order = await refused();
    await reopen(order.id);
    const till = mount();
    await resume(till, order.id);
    const before = till.result.current.order;
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    await complete(till);
    expect(till.result.current).toMatchObject({ error: 'The sale could not be saved: disk gone', saving: false, stage: { kind: 'cart' }, order: before });
    expect(await finished(order.id)).toEqual([]);
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    expect(await finished(order.id)).toHaveLength(1);
  });

  it('S16 a read that fails in resume(): it rejects, the draft and the cart stay', async () => {
    const order = await refused();
    await reopen(order.id);
    const till = mount(), empty = till.result.current.order.id;
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    await act(async () => { await expect(till.result.current.resume(order.id)).rejects.toThrow('disk gone'); });
    expect(till.result.current.order.id).toBe(empty);
    expect(await draftIds()).toEqual([order.id]);
    await resume(till, order.id);
  });

  it('S17 the original was paid back by a discard, no successor: its own answer, the cart cleared', async () => {
    const order = await refused('unknown_variant');
    await reopen(order.id);
    const till = mount();
    await resume(till, order.id);
    await db.pos_orders.findOne(order.id).exec().then((doc) => doc!.incrementalModify((data) => {
      data.payments = data.payments.map((leg) => ({ ...leg, amountMinor: 0, paidBackMinor: leg.amountMinor }));
      return data;
    }));
    await complete(till);
    expect(till.result.current).toMatchObject({ error: DISCARD_PAY_BACK_DONE, saving: false, order: { lineItems: [], payments: [] } });
    expect(await finished(order.id)).toEqual([]);
    await sellNext(till);
  });

  it('S18 a double tap: one read, one clearing, and the next sale completes', async () => {
    const copy = await copyInCart(), { till } = copy;
    const query = vi.spyOn(db.pos_orders.storageInstance, 'query');
    await act(async () => { await Promise.all([till.result.current.complete(), till.result.current.complete()]); });
    expect(query).toHaveBeenCalledTimes(1);
    expect(till.result.current.error).toBe(FINISHED);
    const cleared = till.result.current.order.id;
    await expectCleared(copy);
    expect(till.result.current.order.id).toBe(cleared);
    await sellNext(till);
  });

  it('S19 the same copy opened through switchSale: cleared', async () => {
    const copy = await copyInCart({ release: 'before' });
    await act(async () => { expect(await copy.till.result.current.switchSale(copy.order.id)).toBe(FINISHED); });
    await expectCleared(copy);
  });

  it('S20 two reopened sales, only the other one has a successor: finishes', async () => {
    const other = await copyInCart({ release: 'before' });
    const order = await refused();
    await reopen(order.id);
    await resume(other.till, order.id);
    await complete(other.till);
    expect(other.till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    expect(await finished(order.id)).toHaveLength(1);
    expect(await finished(other.order.id)).toHaveLength(1);
  });
});
