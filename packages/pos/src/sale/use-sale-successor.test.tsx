import { Activity, type ReactNode } from 'react';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { useParkedSales } from '../order/use-parked-sales';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { uuidv7 } from '../pos-order/uuidv7';
import { closingByRegister } from '../register/closing';
import { ensureRegister } from '../register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from '../register/schemas';
import type { CashMovementCollection, ClosureCollection, RegisterSessionCollection } from '../register/session-store';
import { useRegisterSession } from '../register/use-register-session';
import { defaultPaymentMethods } from '@tallyui/core';
import { createSimulatedDriver, type CollectResult } from '../payment-driver';
import { createTaxContext, TaxProvider } from '../tax';
import { COUPONS_UNSUPPORTED } from './discount-codes';
import { paymentMadeFrom, unmarkLeft } from './mounted-sales';
import { DISCARD_PAY_BACK_DONE, enteredNotCompleted, HOLD_CANCEL_NOT_SAVED, HOLD_RELEASE_NOT_SAVED, PARKED_SALE_UNCHECKED, REGISTER_CLOSING, SALE_FINISHED, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_IN_MOTION, SALE_FINISHED_ELSEWHERE_NOT_TAKEN, SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_PAID, SALE_FINISHED_ELSEWHERE_READER, SALE_SAVING, useSale } from './use-sale';

// A restarted page remembers no save of the page before it, so the sale can be reopened while that save still runs.
const page = vi.hoisted(() => {
  const state = { left: Promise.resolve(), leave: () => {} };
  const load = () => { state.left = new Promise<void>((resolve) => { state.leave = resolve; }); };
  load();
  return { get left() { return state.left; }, restart() { state.leave(); load(); } };
});
vi.mock('./mounted-sales', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./mounted-sales')>();
  return { ...actual, registerCompletion: (id: string, owner: object, promise: Promise<void>) =>
    actual.registerCompletion(id, owner, Promise.race([promise, page.left])) };
});

// A refused order O is reopened under its own id; the order S that finishes it is stored with O's id as `saleId`.
// Two copies of one reopened sale must not both finish.
const FINISHED = 'This sale was already finished as another order, which holds its payment. This copy was cleared.';
const FINISHED_PAID = 'This sale was already finished as another order. Give back the payment taken here, then park this sale and resume it to clear it.';

const IN_MOTION = 'Finish or void the payment in progress before completing the sale';

const currency = 'GBP', capabilities = { orderCreate: 12 }, registerId = 'register-1', sessionId = 'session-1';
const taxProps = { pricesIncludeTax: false, ratesPpm: { default: 200000 } };
const taxContext = createTaxContext(taxProps);
type Options = Partial<NonNullable<Parameters<typeof useSale>[1]>>;
type Sale = ReturnType<typeof useSale>;
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;

beforeEach(async () => {
  seen.length = 0;
  db = await createRxDatabase({ name: `successor${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-23T08:00:00Z', counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

type Code = 'coupon_invalid' | 'total_mismatch' | 'unknown_variant';
/** O: a coupon sale of two lines, paid in full and refused by the store. `holdId`: paid by a card hold under this leg id instead. `takenAt`: the payment's time. `off`: what the coupon takes off, before tax. */
async function refused(code: Code = 'coupon_invalid', method: 'cash' | 'external' = 'cash', holdId?: string, takenAt?: string, off = 120): Promise<PosOrder> {
  const builder = createOrderBuilder({ currency, taxContext });
  const lineId = builder.addLine({ productId: 'p1', name: 'Shirt', unitPrice: { amount: 1000, currency }, quantity: 2 });
  builder.addLine({ productId: 'p2', name: 'Bag', unitPrice: { amount: 500, currency } });
  if (code !== 'unknown_variant') builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: off }] }]]) });
  builder.addPayment({ method, amountMinor: builder.getSnapshot().totalMinor, sessionId, ...(takenAt !== undefined ? { takenAt } : {}),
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
/** `finishedElsewhere` in every render of every till, in order. */
const seen: { id: string; told: string | null }[] = [];
function mount(options: Options = {}) {
  return renderHook(() => {
    const sale = useSale({ currency }, saleOptions(options));
    seen.push({ id: sale.order.id, told: sale.finishedElsewhere });
    return sale;
  }, { wrapper });
}
type Till = { result: { current: Sale } };
async function resume(till: Till, id: string, expected: string | null = null) {
  let answer: string | null | undefined;
  await act(async () => { answer = await till.result.current.resume(id); });
  expect(answer).toBe(expected);
  if (expected === null) expect(till.result.current.order.id).toBe(id);
}
const complete = (till: Till) => act(async () => { await till.result.current.complete(); });

/** O and S stored, and a second till holding a copy of O: the first till's insert was still running when its page was restarted, so O was reopened again. */
async function copyInCart({ code = 'coupon_invalid', method = 'cash', holdId, takenAt, off, copy = {}, options = {}, release = 'after' }:
  { code?: Code; method?: 'cash' | 'external'; holdId?: string; takenAt?: string; off?: number; copy?: Reopen; options?: Options; release?: 'before' | 'after' } = {}) {
  const order = await refused(code, method, holdId, takenAt, off);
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
  page.restart();
  await settle();
  expect(await reopen(order.id, copy)).toBe(order.id);
  const insertS = async () => { letIn(); await act(async () => { await stored; }); expect(await finished(order.id)).toHaveLength(1); };
  if (release === 'before') await insertS();
  const onSaleCompleted = vi.fn(async (sale: PosOrder) => { await db.pos_orders.insert(sale); });
  const till = mount({ onSaleCompleted, ...options });
  if (release === 'after') { await resume(till, order.id); await insertS(); }
  return { order, till, onSaleCompleted };
}
type Copy = Awaited<ReturnType<typeof copyInCart>>;
async function expectCleared({ order, till, onSaleCompleted }: Omit<Copy, 'till'> & { till: Till }) {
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
/** What the till did before S was stored. */
async function beforeSuccessor(saleId: string, run: () => Promise<unknown>) {
  const [doc] = await db.pos_orders.find({ selector: { saleId } }).exec(), row = doc.toMutableJSON();
  await doc.remove();
  await run();
  await db.pos_orders.insert(row);
}
/** A payment this till took before S arrived: a sale it can see was finished takes none (#3442). */
async function takenBefore(saleId: string, take: () => Promise<unknown>) {
  await beforeSuccessor(saleId, async () => { await settle(); await take(); });
  await settle();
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
    await takenBefore(order.id, () => takeRest(till));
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
    let id!: string;
    await takenBefore(order.id, async () => { id = await takeRest(till, method); });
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
    let id!: string;
    await takenBefore(order.id, async () => { id = await takeRest(till); });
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
    await beforeSuccessor(copy.order.id, () => act(async () => { expect(await till.result.current.cancelReopenedHold({ legId: holdId, driver })).toEqual({ outcome: 'cancelled' }); }));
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

  it('S14 R10 an ordinary sale with an order stored under its id: finishes, the orders are not asked', async () => {
    const onSaleCompleted = vi.fn(async () => {});
    const till = mount({ onSaleCompleted });
    act(() => { expect(till.result.current.addCustomLine({ name: 'Mug', priceMinor: 300 })).toHaveProperty('id'); });
    await storeSuccessor(till.result.current.order.id);
    await act(async () => { await till.result.current.startTender('cash'); });
    act(() => { till.result.current.addTender({ method: 'cash', amountMinor: till.result.current.order.balanceDueMinor }); });
    await settle();
    const asked = ordersAsked(), known = paymentMadeFrom.size;
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    expect(onSaleCompleted).toHaveBeenCalledTimes(1);
    expect(asked()).toBe(0);
    expect(paymentMadeFrom.size).toBe(known + 1);
  });

  // The product never marks a store order's payment as reopened; the second row is written by hand to hold rule A's storeOrder half.
  it.each([['as the till opens it', {}], ['with a payment marked reopened', { reopened: true as const }]])(
    'S14 R10 a reopened store order %s, with an order stored under its id: finishes, the orders are not asked', async (_name, mark) => {
      const builder = createOrderBuilder({ currency, taxContext,
        storeOrder: { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' } });
      builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency } });
      builder.addPayment({ method: 'external', amountMinor: builder.getSnapshot().totalMinor, reference: 'Cash', storePaymentId: 'p1', locked: true, ...mark });
      const { id } = builder.getSnapshot();
      await writeOrderDraft(db.order_drafts, builder.getSnapshot());
      await storeSuccessor(id);
      const onSaleCompleted = vi.fn(async () => {});
      const till = mount({ onSaleCompleted, capabilities: { orderCreate: 12, orderUpdate: 12 } as Options['capabilities'] });
      const asked = ordersAsked(), known = paymentMadeFrom.size;
      await resume(till, id);
      await complete(till);
      expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
      expect(onSaleCompleted).toHaveBeenCalledTimes(1);
      expect(asked()).toBe(0);
      expect(paymentMadeFrom.size).toBe(known);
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

  it('S16 a read that fails in resume(): it refuses, the draft and the cart stay', async () => {
    const order = await refused();
    await reopen(order.id);
    const till = mount(), empty = till.result.current.order.id;
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    await act(async () => { await expect(till.result.current.resume(order.id)).resolves.toBe(PARKED_SALE_UNCHECKED); });
    expect(till.result.current.order.id).toBe(empty);
    expect(await draftIds()).toEqual([order.id]);
    await resume(till, order.id);
  });

  it('S16b a successor arrives after a failed read: the card confirmed here must be given back', async () => {
    const order = await refused();
    await reopen(order.id, { withoutCoupons: true });
    const till = mount();
    await resume(till, order.id);
    const id = await takeRest(till, 'external');
    expect(till.result.current.order.payments[1].takenAt).toBeUndefined();
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    await complete(till);
    expect(till.result.current.error).toBe('The sale could not be saved: disk gone');
    const card = till.result.current.order.payments[1];
    expect(card).toMatchObject({ id, method: 'external', amountMinor: REST, takenAt: expect.any(String) });
    await act(async () => { await storeSuccessor(order.id); });
    await complete(till);
    expect(till.result.current.error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    expect(till.result.current.order.payments).toMatchObject([{ reopened: true }, card]);
    expect(await finished(order.id)).toHaveLength(1);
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

const FINISHED_READER = "This sale was already finished as another order. The payment taken here on the card reader can't be given back on this till. Park this sale and ask a manager.";
/** What the copy costs beyond the 28.56 the reopened payment covers. */
const REST = 144, REOPENED = 2856;
const enteredRest = enteredNotCompleted('£1.44');
const reader = (status: 'captured' | 'pending' | 'authorized' = 'captured', amountMinor = REST) =>
  ({ method: 'external', methodId: 'card', captureMode: 'server', status, amountMinor }) as const;
type Tender = Parameters<Sale['addTender']>[0];

/** O and S stored, and the copy in the cart with these new payments on it, taken before S arrived. */
async function paidCopy(tenders: Tender[], setup: Parameters<typeof copyInCart>[0] = {}) {
  const copy = await copyInCart({ copy: { withoutCoupons: true }, ...setup }), ids: string[] = [];
  await act(async () => { await copy.till.result.current.startTender('cash'); });
  if (tenders.length) await takenBefore(copy.order.id, async () => { for (const tender of tenders) act(() => { ids.push(copy.till.result.current.addTender(tender)!); }); });
  await settle();
  expect(copy.till.result.current.order.payments.filter((leg) => !leg.reopened)).toMatchObject(tenders.map(({ rounding: _, ...tender }, i) => ({ id: ids[i], ...tender })));
  return { ...copy, ids };
}
const newCash: Tender = { method: 'cash', amountMinor: REST };
const savedPayments = async (id: string) => JSON.parse((await db.order_drafts.findOne(id).exec())?.get('data') ?? '{"payments":[]}').payments as { id: string; reopened?: true; amountMinor: number }[];
/** The page starts again beside what is stored: it knows no save of the page before it. */
async function restart(options: Options = {}) {
  page.restart();
  const till = mount(options);
  await settle(); await settle();
  return till;
}
async function park(till: Till) {
  act(() => { till.result.current.cancelTender(); });
  await act(async () => { expect(await till.result.current.park()).toBeNull(); });
}
/** What the register beside the sale expects, then a real close: its Z. Everything the till is owed is counted, once. */
async function registerFigures(till?: Till) {
  const more = await (db as unknown as RxDatabase).addCollections({ cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema } });
  await ensureRegister(db.register_sessions, 'web');
  const { result } = renderHook(() => useRegisterSession({ sessions: db.register_sessions, register: db.register_sessions, orders: db.pos_orders, drafts: db.order_drafts,
    movements: more.cash_movements as unknown as CashMovementCollection, closures: more.closures as unknown as ClosureCollection,
    storeKey: 'store', registerId, enabled: true, actor: { id: 'cashier@store.test', name: 'Cashier' }, timezone: 'UTC', softwareVersion: '1.0.0',
    tenderInProgress: false, currency, liveSale: () => till?.result.current.registerView() ?? { takenLegs: [], saving: false } }));
  await waitFor(() => expect(result.current.session?.id).toBe(sessionId));
  const { expected } = result.current;
  let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
  await act(async () => { closure = await result.current.actions.closeSession({ counted: { cash: expected.cash ?? 0 } }); });
  const { payment_methods, cash_rounding_minor, discarded_parked_sales } = closure.breakdowns as {
    payment_methods: Record<string, { sales_minor: number }>; cash_rounding_minor?: number; discarded_parked_sales?: unknown };
  return { view: expected, z: closure.till_expected, sales: Object.fromEntries(Object.entries(payment_methods).map(([method, row]) => [method, row.sales_minor])),
    ...(cash_rounding_minor !== undefined ? { rounding: cash_rounding_minor } : {}), ...(discarded_parked_sales !== undefined ? { discarded: discarded_parked_sales } : {}) };
}
/** Every figure of a register that took this cash, and nothing else. */
const cashOnly = (cash: number) => ({ view: { cash }, z: { cash }, sales: { cash } });

describe('a payment the copy took itself (part 2)', () => {
  it('the sentence for a payment this till cannot give back', () => { expect(SALE_FINISHED_ELSEWHERE_READER).toBe(FINISHED_READER); });

  it.each(['cash', 'external'] as const)('T1 reopened %s and new cash, refused, then a restart: back in the cart with its cash, refused again', async (method) => {
    const { order, till, ids } = await paidCopy([newCash], { method });
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED_PAID);
    till.unmount();
    const again = await restart();
    expect(again.result.current.order).toMatchObject({ id: order.id, payments: [{ method, reopened: true, amountMinor: REOPENED }, { id: ids[0], ...newCash }] });
    expect((await savedPayments(order.id)).map((leg) => leg.id)).toContain(ids[0]);
    expect(again.result.current.error).toBe(FINISHED_PAID);
    await complete(again);
    expect(again.result.current).toMatchObject({ error: FINISHED_PAID, saving: false });
    expect(await finished(order.id)).toHaveLength(1);
  });

  it.each(['live', 'parked'] as const)('T7 the %s copy: its new cash is in the drawer and on the Z once', async (state) => {
    const { till } = await paidCopy([newCash]);
    await complete(till);
    if (state === 'parked') await park(till);
    expect(await registerFigures(till)).toEqual(cashOnly(REOPENED + REST));
  });

  it.each([['a reader payment', [reader()]], ['a reader payment and cash', [reader('captured', 100), { method: 'cash', amountMinor: 44 }]]] as [string, Tender[]][])(
    'T13 %s: the till cannot give it back, so the sentence sends the cashier to a manager', async (_name, tenders) => {
      const { order, till, onSaleCompleted } = await paidCopy(tenders);
      const before = till.result.current.order;
      await complete(till);
      expect(till.result.current).toMatchObject({ error: FINISHED_READER, saving: false, order: before });
      expect(await finished(order.id)).toHaveLength(1);
      expect(onSaleCompleted).not.toHaveBeenCalled();
    });

  const holdId = '0198c0de-0000-7000-8000-00000000c0de';
  /** The copy of a sale paid by a card hold; `release`: the reader already answered that it does not know the hold, before S was stored. */
  async function holdCopy(how: 'cancel' | 'release', tenders: Tender[] = []) {
    const driver = { ...createSimulatedDriver(), void: vi.fn().mockResolvedValue({ ok: true }) };
    const copy = await paidCopy(tenders, { method: 'external', holdId, ...(tenders.length ? {} : { copy: {} }) });
    const { result } = copy.till, end = async () => {
      let answer: unknown;
      await act(async () => { answer = await (how === 'cancel' ? result.current.cancelReopenedHold({ legId: holdId, driver }) : result.current.releaseReopenedHold({ legId: holdId })); });
      return answer;
    };
    if (how === 'release') {
      driver.void.mockResolvedValueOnce({ ok: false, reason: 'unknown_payment' });
      await beforeSuccessor(copy.order.id, () => act(async () => { expect(await result.current.cancelReopenedHold({ legId: holdId, driver })).toEqual({ outcome: 'provider', reason: 'unknown_payment' }); }));
      driver.void.mockClear();
    }
    const original = (await db.pos_orders.findOne(copy.order.id).exec())!.toMutableJSON();
    const unchanged = async () => {
      expect(driver.void).not.toHaveBeenCalled();
      expect((await db.pos_orders.findOne(copy.order.id).exec())!.toMutableJSON()).toEqual(original);
    };
    return { ...copy, driver, end, unchanged };
  }

  it.each(['cancel', 'release'] as const)('T15 %s a hold the finished order counts: nothing sent, the original as it was, the copy cleared', async (how) => {
    const copy = await holdCopy(how);
    expect(await copy.end()).toEqual({ outcome: 'refused', error: FINISHED });
    await copy.unchanged();
    expect(copy.till.result.current.error).toBe(FINISHED);
    await expectCleared(copy);
    await sellNext(copy.till);
  });

  it.each(['cancel', 'release'] as const)('T16 %s with new cash on the copy: nothing sent, the original and the cart as they were', async (how) => {
    const copy = await holdCopy(how, [newCash]), before = copy.till.result.current.order;
    expect(await copy.end()).toEqual({ outcome: 'refused', error: FINISHED_PAID });
    await copy.unchanged();
    expect(copy.till.result.current).toMatchObject({ error: FINISHED_PAID, saving: false, order: before });
  });

  it.each([['cancel', HOLD_CANCEL_NOT_SAVED], ['release', HOLD_RELEASE_NOT_SAVED]] as const)('T18 %s when the read for the finished order fails: nothing sent, not saved, unlocked', async (how, error) => {
    const copy = await holdCopy(how), before = copy.till.result.current.order;
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    expect(await copy.end()).toEqual({ outcome: 'refused', error });
    await copy.unchanged();
    expect(copy.till.result.current).toMatchObject({ error, saving: false, order: before });
  });

  it.each([['another session', 'session-2', registerId, 'other-session'], ['another register', sessionId, 'register-2', 'other-register']])(
    'T2 the restart is in %s: an unfinished parked sale with its cash', async (_name, session, register, reason) => {
      const { order, till, ids } = await paidCopy([newCash]);
      await complete(till);
      till.unmount();
      if (session !== sessionId) await db.register_sessions.insert({ id: session, register_id: register, status: 'open', opened_at_gmt: '2026-12-23T09:00:00Z', counted_float_minor: 0 });
      const again = await restart({ registerId: register, session: { id: session, sessions: db.register_sessions } });
      expect(again.result.current.demoted).toEqual([{ id: order.id, reason }]);
      expect((await savedPayments(order.id)).filter((leg) => !leg.reopened)).toMatchObject([{ id: ids[0], ...newCash }]);
    });

  it.each(['captured', 'pending'] as const)('T3 a %s reader payment on the copy, then a restart: the draft is kept', async (status) => {
    const { order, till, ids } = await paidCopy([reader(status)]);
    await complete(till);
    till.unmount();
    const again = await restart();
    expect((await savedPayments(order.id)).filter((leg) => !leg.reopened)).toMatchObject([{ id: ids[0], status }]);
    expect(again.result.current.order.payments).toMatchObject([{ reopened: true }, { id: ids[0], status }]);
  });

  it('T4 the new cash was given back, so only reopened money is live: a restart removes the draft', async () => {
    const { order, till, ids } = await paidCopy([newCash]);
    act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
    await settle();
    expect(await savedPayments(order.id)).toMatchObject([{ reopened: true }, { id: ids[0], status: 'voided' }]);
    till.unmount();
    const again = await restart();
    expect(await draftIds()).toEqual([]);
    expect(again.result.current).toMatchObject({ demoted: [], order: { lineItems: [], payments: [] } });
  });

  /** Finishes the sale in the cart and stops the till on the receipt, where the sale's own autosaved live draft is still stored. */
  async function finishedDraftLeft(till: ReturnType<typeof mount>) {
    await settle();
    const rows = (await db.order_drafts.find().exec()).map((row) => row.toMutableJSON());
    expect(rows).toMatchObject([{ id: till.result.current.order.id }]);
    expect(JSON.parse(rows[0].data).live).toMatchObject({ sessionId });
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    till.unmount();
    expect((await db.order_drafts.find().exec()).map((row) => row.toMutableJSON())).toMatchObject([{ id: rows[0].id, data: rows[0].data }]);
    const { payments, enteredPayment } = JSON.parse(rows[0].data);
    return { payments: (payments as { takenAt?: string; reopened?: true }[]).filter((leg) => !leg.reopened), enteredPayment };
  }
  /** An ordinary sale of 3.60, paid this way. */
  async function ordinarySale(method: 'cash' | 'external', tenders: Tender[], set?: Parameters<Sale['setTender']>[0]) {
    const till = mount();
    act(() => { expect(till.result.current.addCustomLine({ name: 'Mug', priceMinor: 300 })).toHaveProperty('id'); });
    await act(async () => { await till.result.current.startTender(method); });
    for (const tender of tenders) act(() => { expect(till.result.current.addTender(tender)).toEqual(expect.any(String)); });
    if (set) act(() => { till.result.current.setTender(set); });
    return till;
  }
  async function reopenedSale() {
    const order = await refused();
    await reopen(order.id, { withoutCoupons: true });
    const till = mount();
    await resume(till, order.id);
    await takeRest(till);
    return till;
  }
  const finishedSales: [string, () => Promise<ReturnType<typeof mount>>, Record<string, number>, boolean][] = [
    ['T5 cash with change', () => ordinarySale('cash', [{ method: 'cash', amountMinor: 500 }]), { cash: 360 }, true],
    ['T5 cash and a card', () => ordinarySale('cash', [{ method: 'cash', amountMinor: 100 }, { method: 'external', amountMinor: 260 }]), { cash: 100, external: 260 }, true],
    ['T5 a reader payment', () => ordinarySale('cash', [reader('captured', 360)]), { external: 360 }, true],
    ['T5 a manual card', () => ordinarySale('cash', [{ method: 'external', amountMinor: 360 }]), { external: 360 }, true],
    ['T5 a pre-filled card never taken by hand', () => ordinarySale('external', []), { external: 360 }, false],
    ['T5 a cash amount typed in, with change', () => ordinarySale('cash', [], { method: 'cash', amountMinor: 500 }), { cash: 360 }, false],
    ['T6 a reopened sale with new cash', reopenedSale, { cash: REOPENED + REST }, true],
  ];
  it.each(finishedSales)('%s: finished, its live draft still there, then a restart: removed', async (_name, sell, _figures, stamped) => {
    const { payments, enteredPayment } = await finishedDraftLeft(await sell());
    if (stamped) expect(payments.every((leg) => leg.takenAt !== undefined)).toBe(true);
    else {
      expect(payments).toEqual([]);
      expect(enteredPayment).toMatchObject(_figures.cash ? { method: 'cash', amountMinor: 500 } : { method: 'external', amountMinor: 360 });
    }
    const again = await restart();
    expect(await draftIds()).toEqual([]);
    expect(again.result.current).toMatchObject({ demoted: [], restored: null, order: { lineItems: [], payments: [] } });
  });
  it.each(finishedSales)('T9 %s: finished, its live draft still there: the register counts it once', async (_name, sell, figures) => {
    await finishedDraftLeft(await sell());
    expect(await registerFigures()).toEqual({ view: { cash: 0, ...figures }, z: { cash: 0, ...figures }, sales: figures });
  });

  it('P8 an ordinary sale whose draft writes and removal failed after its cash was given back: the till cannot tell, so a restart keeps the draft and asks, one order', async () => {
    const till = await ordinarySale('cash', [{ method: 'cash', amountMinor: 360 }]), { id, payments } = till.result.current.order;
    await settle();
    const failing = vi.spyOn(db.order_drafts, 'upsert').mockRejectedValue(new Error('disk busy'));
    const stuck = vi.spyOn(db.order_drafts.storageInstance, 'bulkWrite').mockRejectedValue(new Error('disk busy'));
    act(() => { expect(till.result.current.voidTender(payments[0].id)).toBe(true); });
    act(() => { expect(till.result.current.addTender({ method: 'external', amountMinor: 360 })).toEqual(expect.any(String)); });
    await settle();
    await complete(till);
    await settle();
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    expect(stuck).toHaveBeenCalled();
    till.unmount();
    await settle();
    failing.mockRestore();
    stuck.mockRestore();
    expect(await savedPayments(id)).toMatchObject([{ method: 'cash', amountMinor: 360, takenAt: expect.any(String) }]);
    unmarkLeft(db.order_drafts, id); // the list is in the page's memory
    const again = await restart();
    expect(again.result.current.order).toMatchObject({ id, payments: [{ id: payments[0].id, method: 'cash', amountMinor: 360 }] });
    expect(again.result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    await complete(again);
    expect(again.result.current.error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    act(() => { expect(again.result.current.voidTender(payments[0].id)).toBe(true); });
    await complete(again);
    expect(again.result.current.error).toBe(FINISHED);
    expect(await draftIds()).toEqual([]);
    expect(await finished(id)).toMatchObject([{ payments: [{ method: 'external', amountMinor: 360 }] }]);
  });

  it('P8b the same sale when only its draft writes failed: the finished sale takes its old copy away, so a restart asks nothing', async () => {
    const till = await ordinarySale('cash', [{ method: 'cash', amountMinor: 360 }]), { id, payments } = till.result.current.order;
    await settle();
    const failing = vi.spyOn(db.order_drafts, 'upsert').mockRejectedValue(new Error('disk busy'));
    act(() => { expect(till.result.current.voidTender(payments[0].id)).toBe(true); });
    act(() => { expect(till.result.current.addTender({ method: 'external', amountMinor: 360 })).toEqual(expect.any(String)); });
    await settle();
    expect(await draftIds()).toEqual([id]);
    await complete(till);
    await settle();
    expect(await draftIds()).toEqual([]);
    till.unmount();
    failing.mockRestore();
    const again = await restart();
    expect(again.result.current).toMatchObject({ demoted: [], restored: null, order: { lineItems: [], payments: [] } });
    expect(await finished(id)).toMatchObject([{ payments: [{ method: 'external', amountMinor: 360 }] }]);
  });

  it('T6 the finished order arrives after the restart, with the same new cash: counted once, and the copy cleared', async () => {
    const order = await refused();
    await reopen(order.id, { withoutCoupons: true });
    let sale!: PosOrder;
    const first = mount({ onSaleCompleted: (posOrder) => { sale = posOrder; return new Promise(() => {}); } });
    await resume(first, order.id);
    await takeRest(first);
    act(() => { void first.result.current.complete(); });
    await settle();
    first.unmount();
    const onSaleCompleted = vi.fn(async () => {}), till = await restart({ onSaleCompleted });
    expect(till.result.current.order).toMatchObject({ id: order.id, payments: [{ reopened: true }, newCash] });
    await db.pos_orders.insert(sale);
    expect(await registerFigures(till)).toEqual(cashOnly(REOPENED + REST));
    await db.register_sessions.findOne(sessionId).exec().then((doc) => doc!.incrementalPatch({ status: 'open' }));
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED);
    await expectCleared({ order, till, onSaleCompleted });
  });

  /** As T6, but the rest is `setTender`'s pre-filled payment, saved as a note. `sale` is S, not stored yet. `appRestarted`: not the sale screen only. */
  async function preFilledCopy(method: 'cash' | 'external', handedOver = REST, appRestarted = false) {
    const order = await refused();
    await reopen(order.id, { withoutCoupons: true });
    let sale!: PosOrder;
    const first = mount({ onSaleCompleted: (posOrder) => { sale = posOrder; return new Promise(() => {}); } });
    await resume(first, order.id);
    await act(async () => { await first.result.current.startTender(method); });
    act(() => { first.result.current.setTender({ method, amountMinor: handedOver }); });
    await settle();
    act(() => { void first.result.current.complete(); });
    await settle();
    first.unmount();
    if (appRestarted) { paymentMadeFrom.clear(); }
    expect(sale.payments).toMatchObject([{ method: 'cash', amountMinor: REOPENED }, { method, amountMinor: REST, takenAt: expect.any(String) }]);
    const onSaleCompleted = vi.fn(async () => {}), till = await restart({ onSaleCompleted });
    expect(till.result.current.order).toMatchObject({ id: order.id, payments: [{ reopened: true }] });
    expect(till.result.current.enteredPayment).toMatchObject({ method, amountMinor: handedOver });
    return { order, till, onSaleCompleted, sale };
  }
  it.each([
    ['P1 card', 'external', REST, { cash: REOPENED, external: REST }, false],
    ['P2 cash', 'cash', REST, { cash: REOPENED + REST }, false],
    ['P3 cash with 5.00 typed in', 'cash', 500, { cash: REOPENED + REST }, false],
    ['Q5 R7 card, the app itself restarted,', 'external', REST, { cash: REOPENED, external: REST }, true],
  ] as const)('%s pre-filled, and the finished order that arrives after the restart holds it: the copy cleared, counted once', async (_name, method, handedOver, figures, appRestarted) => {
    const { sale, ...copy } = await preFilledCopy(method, handedOver, appRestarted);
    if (handedOver !== REST) expect(sale.payments[1]).toMatchObject({ tenderedMinor: 500, changeMinor: 356 });
    await db.pos_orders.insert(sale);
    await complete(copy.till);
    expect(copy.till.result.current.error).toBe(FINISHED);
    await expectCleared(copy);
    expect(await registerFigures(copy.till)).toEqual({ view: figures, z: figures, sales: figures });
  });

  /** A sale screen that can be hidden, as S1's. */
  function screen() {
    const till: Till = { result: { current: undefined! } };
    function Screen() { till.result.current = useSale({ currency }, saleOptions()); return null; }
    const view = (mode: 'visible' | 'hidden') => <TaxProvider {...taxProps}><Activity mode={mode}><Screen /></Activity></TaxProvider>;
    const { rerender } = render(view('visible'));
    return { till, show: (mode: 'visible' | 'hidden') => rerender(view(mode)) };
  }
  /** Pre-fills the rest from the cart, so the sale can still be parked. Returns the payment's id. */
  function preFill({ result }: Till, method: 'cash' | 'external') {
    act(() => { result.current.setTender({ method, amountMinor: REST }); });
    const { payments, balanceDueMinor } = result.current.order;
    expect(payments).toMatchObject([{ reopened: true, amountMinor: REOPENED }, { method, amountMinor: REST }]);
    expect([payments[1].takenAt, balanceDueMinor]).toEqual([undefined, 0]);
    return payments[1].id;
  }
  /** Two copies of O in one running app, each with a pre-filled payment of its own. The first is finished and stored; `till` has the other. */
  async function twoPreFilled(method: 'cash' | 'external') {
    const order = await refused(), first = screen();
    await reopen(order.id, { withoutCoupons: true });
    await resume(first.till, order.id);
    first.show('hidden');
    expect(await reopen(order.id, { withoutCoupons: true })).toBe(order.id);
    const onSaleCompleted = vi.fn(async () => {}), till = mount({ onSaleCompleted });
    await resume(till, order.id);
    const id = preFill(till, method);
    first.show('visible');
    expect(preFill(first.till, method)).not.toBe(id);
    await complete(first.till);
    expect(await finished(order.id)).toMatchObject([{ payments: [{ amountMinor: REOPENED }, { method, amountMinor: REST, takenAt: expect.any(String) }] }]);
    return { order, till, onSaleCompleted };
  }

  it.each([['Q1', 'external'], ['Q2', 'cash']] as const)('%s two copies in one app each pre-filled the rest (%s): the second one is asked back, nothing changes', async (_name, method) => {
    const { order, till, onSaleCompleted } = await twoPreFilled(method), before = till.result.current.order;
    await complete(till);
    expect(till.result.current).toMatchObject({ error: FINISHED_PAID, saving: false, order: before });
    expect(await finished(order.id)).toHaveLength(1);
    expect(onSaleCompleted).not.toHaveBeenCalled();
  });

  it('Q6 the same copy parked and resumed: asked about the entry at once, and at Complete', async () => {
    const copy = await twoPreFilled('external'), { order, till } = copy;
    const payments = [till.result.current.order.payments[0]];
    await act(async () => { expect(await till.result.current.park()).toBeNull(); });
    await resume(till, order.id);
    expect(till.result.current).toMatchObject({ error: enteredRest, enteredPayment: { sentence: enteredRest }, order: { payments } });
    await complete(till);
    expect(till.result.current).toMatchObject({ error: enteredRest, enteredPayment: { sentence: enteredRest }, saving: false, order: { payments } });
    expect(await finished(order.id)).toHaveLength(1);
    act(() => { expect(till.result.current.settleEnteredPayment(false)).toBeNull(); });
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED);
    await expectCleared(copy);
  });

  it('Q3 the draft with its pre-filled payment finished on a second screen: the first screen is cleared, no second order', async () => {
    const order = await refused(), { till, show } = screen();
    await reopen(order.id, { withoutCoupons: true });
    await resume(till, order.id);
    const id = preFill(till, 'external');
    await settle();
    show('hidden');
    const second = await restart();
    expect(second.result.current).toMatchObject({ order: { id: order.id, payments: [{ reopened: true }] }, enteredPayment: { method: 'external', amountMinor: REST } });
    act(() => { expect(second.result.current.settleEnteredPayment(true)).toBeNull(); });
    expect(second.result.current.order).toMatchObject({ id: order.id, payments: [{ reopened: true }, { id }] });
    await complete(second);
    expect(second.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    second.unmount();
    show('visible');
    await settle();
    expect(till.result.current.order).toMatchObject({ id: order.id, payments: [{ reopened: true }, { id }] });
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED);
    await expectCleared({ order, till, onSaleCompleted: vi.fn() });
  });

  // The second S is the till's own order with its card payment written over as cash.
  it.each([['only the reopened payment', false], ['cash of the same amount', true]])('P4 a pre-filled card, and the finished order holds %s: asked, nothing changes', async (_name, asCash) => {
    let copy: Pick<Copy, 'order' | 'till' | 'onSaleCompleted'>;
    if (asCash) {
      const { sale, ...rest } = await preFilledCopy('external');
      copy = rest;
      await db.pos_orders.insert({ ...sale, payments: sale.payments.map((leg) => leg.method === 'external' ? { ...leg, method: 'cash' as const, tenderedMinor: REST, changeMinor: 0 } : leg) });
    } else {
      copy = await copyInCart({ copy: { withoutCoupons: true } });
      await takenBefore(copy.order.id, () => act(async () => { await copy.till.result.current.startTender('external'); }));
      await settle();
    }
    const before = copy.till.result.current.order;
    if (!asCash) {
      expect(before.payments).toMatchObject([{ reopened: true }, { method: 'external', amountMinor: REST }]);
      expect(before.payments[1].takenAt).toBeUndefined();
    }
    await complete(copy.till);
    expect(copy.till.result.current).toMatchObject({ error: asCash ? enteredRest : FINISHED_PAID, saving: false, order: before });
    if (asCash) expect(copy.till.result.current.enteredPayment).toMatchObject({ method: 'external', amountMinor: REST, sentence: enteredRest });
    expect(await finished(copy.order.id)).toHaveLength(1);
    expect(copy.onSaleCompleted).not.toHaveBeenCalled();
  });

  // Half off: the coupon gone, the rest is as much as the reopened payment.
  it.each([['with its time', '2026-12-23T09:00:00.000Z'], ['with no time', undefined]])('P7 the reopened cash (%s) equals the pre-filled cash, and the finished order holds the reopened one only: asked', async (_name, takenAt) => {
    const { order, till, onSaleCompleted } = await copyInCart({ copy: { withoutCoupons: true }, takenAt, off: 1250 });
    await takenBefore(order.id, async () => {
      await act(async () => { await till.result.current.startTender('cash'); });
      act(() => { till.result.current.setTender({ method: 'cash', amountMinor: 1500 }); });
    });
    const before = till.result.current.order;
    expect(before).toMatchObject({ balanceDueMinor: 0, payments: [{ method: 'cash', reopened: true, amountMinor: 1500 }, { method: 'cash', amountMinor: 1500 }] });
    expect(before.payments[0].takenAt).toBe(takenAt);
    await complete(till);
    expect(till.result.current).toMatchObject({ error: FINISHED_PAID, saving: false, order: before });
    expect(onSaleCompleted).not.toHaveBeenCalled();
    expect(await finished(order.id)).toHaveLength(1);
  });

  // As P7 with no time, but the finished order holds the pre-filled cash too. A till that restarted before Complete stores it without a time.
  it.each([['P10 with its time', false], ['P11 without a time', true]])('%s: the finished order holds the reopened cash and as much pre-filled cash: the copy cleared, counted once', async (_name, restarted) => {
    const order = await refused('coupon_invalid', 'cash', undefined, undefined, 1250);
    await reopen(order.id, { withoutCoupons: true });
    let sale!: PosOrder;
    const options: Options = { onSaleCompleted: (posOrder) => { sale = posOrder; return new Promise(() => {}); } };
    let first = mount(options);
    await resume(first, order.id);
    await act(async () => { await first.result.current.startTender('cash'); });
    act(() => { first.result.current.setTender({ method: 'cash', amountMinor: 1500 }); });
    await settle();
    const draft = (await db.order_drafts.findOne(order.id).exec())!.toMutableJSON();
    if (restarted) {
      first.unmount();
      // An older till saved the untimed payment itself. The other copy still has today's note.
      await writeOrderDraft(db.order_drafts, first.result.current.order, undefined, { live: JSON.parse(draft.data).live });
      first = await restart(options);
    }
    act(() => { void first.result.current.complete(); });
    await settle();
    first.unmount();
    expect(sale.payments).toMatchObject([{ method: 'cash', amountMinor: 1500 }, { method: 'cash', amountMinor: 1500 }]);
    expect(sale.payments.map((leg) => leg.takenAt)).toEqual([undefined, restarted ? undefined : expect.any(String)]);
    if (restarted) await db.order_drafts.upsert(draft);
    const onSaleCompleted = vi.fn(async () => {}), till = await restart({ onSaleCompleted });
    expect(till.result.current.order).toMatchObject({ id: order.id, payments: [{ reopened: true, amountMinor: 1500 }] });
    expect(till.result.current.enteredPayment).toMatchObject({ method: 'cash', amountMinor: 1500 });
    await db.pos_orders.insert(sale);
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED);
    await expectCleared({ order, till, onSaleCompleted });
    expect(await registerFigures(till)).toEqual(cashOnly(3000));
  });

  it.each(['live', 'parked'] as const)('T8 the %s copy: its new reader payment is in the card figure once', async (state) => {
    const { till } = await paidCopy([reader()]);
    await complete(till);
    if (state === 'parked') await park(till);
    const figures = { cash: REOPENED, external: REST };
    expect(await registerFigures(till)).toEqual({ view: figures, z: figures, sales: figures });
  });

  it.each(['live', 'parked'] as const)('T10 the %s copy after its cash was given back: as if never taken', async (state) => {
    const { till, ids } = await paidCopy([newCash]);
    await complete(till);
    act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
    if (state === 'parked') await park(till);
    expect(await registerFigures(till)).toEqual(cashOnly(REOPENED));
  });

  it.each(['live', 'parked'] as const)('T11 the %s copy: the rounding of its new cash is on the Z with it, once', async (state) => {
    const { till } = await paidCopy([{ method: 'cash', amountMinor: 145, rounding: { incrementMinor: 5, mode: 'nearest' } }], { options: { capabilities: { orderCreate: 12, cashRounding: true } as Options['capabilities'] } });
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED_PAID);
    if (state === 'parked') await park(till);
    expect(await registerFigures(till)).toEqual({ ...cashOnly(REOPENED + 145), rounding: 1 });
  });

  it.each([['new cash', newCash], ['a manual card', { method: 'external', amountMinor: REST }]] as [string, Tender][])('T12 %s only: the cashier can give it back', async (_name, tender) => {
    const { till } = await paidCopy([tender]), before = till.result.current.order;
    await complete(till);
    expect(till.result.current).toMatchObject({ error: FINISHED_PAID, saving: false, order: before });
  });

  it('T14 R1 a copy with a reader payment is parked and resumed: opens with it and says so at once, refused again', async () => {
    const { order, till, ids } = await paidCopy([reader()]);
    await complete(till);
    await park(till);
    await resume(till, order.id);
    expect(till.result.current.order.payments).toMatchObject([{ reopened: true }, { id: ids[0], ...reader() }]);
    expect(till.result.current.error).toBe(FINISHED_READER);
    await complete(till);
    expect(till.result.current).toMatchObject({ error: FINISHED_READER, saving: false });
    expect(await finished(order.id)).toHaveLength(1);
  });

  it.each([
    ['R2 new cash', [newCash], FINISHED_PAID],
    ['R3 cash and a reader payment', [{ method: 'cash', amountMinor: 44 }, reader('captured', 100)], FINISHED_READER],
  ] as [string, Tender[], string][])('%s on the parked copy: it opens with its payments, and the sentence is there before Complete', async (_name, tenders, sentence) => {
    const { order, till, ids } = await paidCopy(tenders);
    await park(till);
    expect(till.result.current.error).toBeNull();
    await resume(till, order.id);
    expect(till.result.current.order.payments.map((leg) => leg.id).slice(1)).toEqual(ids);
    expect(till.result.current).toMatchObject({ error: sentence, saving: false, stage: { kind: 'cart' } });
  });

  it('R4 the parked copy holds only a payment the finished order holds too: resume clears it', async () => {
    const order = await refused();
    await reopen(order.id, { withoutCoupons: true });
    let sale!: PosOrder;
    const first = mount({ onSaleCompleted: (posOrder) => { sale = posOrder; return new Promise(() => {}); } });
    await resume(first, order.id);
    await takeRest(first);
    act(() => { void first.result.current.complete(); });
    await settle();
    first.unmount();
    const onSaleCompleted = vi.fn(async () => {}), till = await restart({ onSaleCompleted });
    await park(till);
    await db.pos_orders.insert(sale);
    await resume(till, order.id, FINISHED);
    await expectCleared({ order, till, onSaleCompleted });
  });

  it('R6 a new payment and no finished order: the parked sale opens without a sentence', async () => {
    const order = await refused();
    await reopen(order.id, { withoutCoupons: true });
    const till = mount();
    await resume(till, order.id);
    const id = await takeRest(till);
    await park(till);
    await resume(till, order.id);
    expect(till.result.current).toMatchObject({ error: null, order: { payments: [{ reopened: true }, { id }] } });
  });

  it('R7 the copy that said so at resume, its cash given back, parked and resumed: cleared', async () => {
    const copy = await paidCopy([newCash]), { order, till, ids } = copy;
    await park(till);
    await resume(till, order.id);
    expect(till.result.current.error).toBe(FINISHED_PAID);
    act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
    await park(till);
    await resume(till, order.id, FINISHED);
    await expectCleared(copy);
  });

  // A sale that holds money keeps its prices and its discounts, so the coupon here is one that took nothing off.
  it('R8 a coupon that is removed at the resume: both are said, the finished order last', async () => {
    const { order, till } = await paidCopy([reader()]);
    await park(till);
    const doc = (await db.order_drafts.findOne(order.id).exec())!;
    await doc.incrementalPatch({ data: JSON.stringify({ ...JSON.parse(doc.get('data')), coupons: [{ code: 'gift', couponId: 'c2', discountMinor: 0, discountTaxMinor: 0 }] }) });
    await resume(till, order.id);
    expect(till.result.current.error).toBe(`Coupon gift was removed: ${COUPONS_UNSUPPORTED}. ${FINISHED_READER}`);
  });

  it('a read that fails while a copy with new cash is resumed: it refuses, the draft stays, and the next resume opens it', async () => {
    const { order, till } = await paidCopy([newCash]);
    await park(till);
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    await act(async () => { await expect(till.result.current.resume(order.id)).resolves.toBe(PARKED_SALE_UNCHECKED); });
    expect(await draftIds()).toEqual([order.id]);
    await resume(till, order.id);
    expect(till.result.current.error).toBe(FINISHED_PAID);
  });

  it('T14 a manager discards the parked copy: its reader payment stays on the Z, which names the sale', async () => {
    const { order, till } = await paidCopy([reader()]);
    await complete(till);
    await park(till);
    const { result } = renderHook(() => useParkedSales(db.order_drafts));
    await act(async () => { await result.current.discardWithApproval(order.id, { sessionId, approvedBy: 'manager@store.test', approvedByName: 'Manager', reason: 'finished twice' }); });
    const figures = { cash: REOPENED, external: REST };
    expect(await registerFigures(till)).toEqual({ view: figures, z: figures, sales: figures, discarded: [expect.objectContaining({ draft_id: order.id })] });
  });

  const rounds: Options = { capabilities: { orderCreate: 12, cashRounding: true } as Options['capabilities'] };
  /**
   * S's insert is still running when the sale screen restarts, so the copy comes back with the two cash payments S holds too. The second to go
   * is given back there and taken again on a card terminal, and then S lands. `rounded`: the cash that stays is a part rounded from 1.01.
   */
  async function sharedCopy(state: 'live' | 'parked', rounded = false) {
    const options = rounded ? rounds : {}, order = await refused();
    await reopen(order.id, { withoutCoupons: true });
    let sale!: PosOrder;
    const first = mount({ ...options, onSaleCompleted: (posOrder) => { sale = posOrder; return new Promise(() => {}); } });
    await resume(first, order.id);
    await act(async () => { await first.result.current.startTender('cash'); });
    const units = { [first.result.current.order.lineItems[1].id]: 1 };
    let stays!: string | null, goes!: string | null;
    act(() => { stays = first.result.current.addTender({ method: 'cash', amountMinor: 100, ...(rounded ? { amountMinor: 101, tenderedMinor: 100, units, rounding: { incrementMinor: 5, mode: 'nearest' } } : {}) }); });
    const rest = first.result.current.order.balanceDueMinor;
    act(() => { goes = first.result.current.addTender({ method: 'cash', amountMinor: rest }); });
    act(() => { void first.result.current.complete(); });
    await settle();
    expect(sale.payments).toMatchObject([{ amountMinor: REOPENED }, { method: 'cash', amountMinor: 100 }, { method: 'cash', amountMinor: rest }]);
    first.unmount();
    const till = await restart(options);
    await act(async () => { await till.result.current.startTender('cash'); });
    act(() => { expect(till.result.current.voidTender(goes!)).toBe(true); });
    act(() => { expect(till.result.current.addTender({ method: 'external', amountMinor: rest })).toEqual(expect.any(String)); });
    await settle();
    await db.pos_orders.insert(sale);
    expect(till.result.current.order).toMatchObject({ id: order.id, payments: [{ reopened: true }, { id: stays, amountMinor: 100 }, { id: goes, status: 'voided' }, { method: 'external', amountMinor: rest }] });
    if (state === 'parked') await park(till);
    return { order, till, sale, rest };
  }

  it.each(['live', 'parked'] as const)('G1 the %s copy shares a payment with the finished order: that one counts once, its own card beside it', async (state) => {
    const { till, rest } = await sharedCopy(state), figures = { cash: 3000, external: 44 };
    expect(rest).toBe(44);
    expect(await registerFigures(till)).toEqual({ view: figures, z: figures, sales: figures });
  });

  it.each(['live', 'parked'] as const)('G2 the %s copy shares a rounded cash payment: its rounding is on the Z once', async (state) => {
    const { till, sale, rest } = await sharedCopy(state, true), figures = { cash: REOPENED + 100 + rest, external: rest };
    expect(sale.cashRoundings).toMatchObject([{ paymentId: sale.payments[1].id, minor: -1 }]);
    expect(till.result.current.order.cashRoundings ?? []).toHaveLength(state === 'live' ? 1 : 0);
    expect(await registerFigures(till)).toEqual({ view: figures, z: figures, sales: figures, rounding: -1 });
  });

  it('G3 a manager discards the parked copy: the Z names it with its own card payment only', async () => {
    const { order, till } = await sharedCopy('parked'), figures = { cash: 3000, external: 44 };
    const { result } = renderHook(() => useParkedSales(db.order_drafts));
    await act(async () => { await result.current.discardWithApproval(order.id, { sessionId, approvedBy: 'manager@store.test', approvedByName: 'Manager', reason: 'finished twice' }); });
    expect(await registerFigures(till)).toEqual({ view: figures, z: figures, sales: figures, discarded: [expect.objectContaining({ draft_id: order.id, by_method: { external: 44 } })] });
  });

  it('T19 a parked copy with a card payment still pending: resume opens it', async () => {
    const { order, till, ids } = await paidCopy([reader('pending')]);
    await park(till);
    await resume(till, order.id);
    expect(till.result.current.order.payments).toMatchObject([{ reopened: true }, { id: ids[0], status: 'pending' }]);
  });

  it.each(['pending', 'authorized'] as const)('Q7 a parked copy with a card payment still %s: resume says what Complete says', async (status) => {
    const sentence = status === 'pending' ? VOID_IT : FINISHED_READER;
    const { order, till, ids } = await paidCopy([reader(status)]);
    await park(till);
    await resume(till, order.id);
    expect(till.result.current).toMatchObject({ error: sentence, order: { payments: [{ reopened: true }, { id: ids[0], status }] } });
    await complete(till);
    expect(till.result.current).toMatchObject({ error: sentence, saving: false });
    expect(await finished(order.id)).toHaveLength(1);
  });

  it('T20 the finished order was refused by the store: the copy is still cleared, no second order', async () => {
    const copy = await copyInCart(), [successor] = await finished(copy.order.id);
    await db.pos_orders.findOne(successor.id).exec().then((doc) => doc!.incrementalPatch({ syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' } }));
    await complete(copy.till);
    expect(copy.till.result.current.error).toBe(FINISHED);
    await expectCleared(copy);
  });

  /** resume() stopped inside its read for a finished order; `letIn` lets the read go on. */
  async function resumeHeld({ order, till }: Copy) {
    let letIn!: () => void, answer!: Promise<string | null>;
    const held = new Promise<void>((resolve) => { letIn = resolve; }), storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
    const asked = vi.spyOn(storage, 'query').mockImplementationOnce(async (prepared) => { await held; return query(prepared); });
    act(() => { answer = till.result.current.resume(order.id); });
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    return async () => { let result: string | null = null; await act(async () => { letIn(); result = await answer; }); return result; };
  }

  it('T21 the screen closes while resume reads the finished order: the draft stays', async () => {
    const copy = await copyInCart({ release: 'before' }), end = await resumeHeld(copy);
    copy.till.unmount();
    expect(await end()).toBe('The sale screen closed while the sale was being resumed; resume it again');
    expect(await savedPayments(copy.order.id)).toMatchObject([{ reopened: true }]);
  });

  it('T21 the cart cannot change while resume reads the finished order: every edit is refused', async () => {
    const copy = await copyInCart({ release: 'before' }), end = await resumeHeld(copy), { result } = copy.till, before = result.current.order;
    act(() => { result.current.addCustomLine({ name: 'Mug', priceMinor: 300 }); result.current.setNote('gift'); result.current.setCustomer({ id: 'c1', name: 'Jo' } as Parameters<Sale['setCustomer']>[0]); });
    expect(result.current).toMatchObject({ error: SALE_SAVING, order: before });
    expect(await end()).toBe(FINISHED);
    await expectCleared(copy);
  });

  it('T22 the read of the original fails in complete(): said, unlocked, nothing finalized', async () => {
    const order = await refused('unknown_variant');
    await reopen(order.id);
    const onSaleCompleted = vi.fn(async () => {}), till = mount({ onSaleCompleted });
    await resume(till, order.id);
    const before = till.result.current.order;
    vi.spyOn(db.pos_orders, 'findOne').mockReturnValueOnce({ exec: () => Promise.reject(new Error('disk gone')) } as never);
    await act(async () => { await till.result.current.complete().catch(() => {}); });
    expect(till.result.current).toMatchObject({ error: 'The sale could not be saved: disk gone', saving: false, stage: { kind: 'cart' }, order: before });
    expect(onSaleCompleted).not.toHaveBeenCalled();
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
  });

  const VOID_IT = "This sale was already finished as another order, so don't finish the payment in progress: the customer would pay twice. Void it, then park this sale and resume it to clear it.";
  const PARTLY_PAID = 'This sale is partly paid. Take the rest of the payment or void the paid legs first.';
  const moving = ['pending', 'authorized'] as const;
  /** The next read of the stored orders stops until `letIn`. */
  function holdRead() {
    let letIn!: () => void;
    const held = new Promise<void>((resolve) => { letIn = resolve; }), storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
    const asked = vi.spyOn(storage, 'query').mockImplementationOnce(async (prepared) => { await held; return query(prepared); });
    return { letIn, asked };
  }
  const press = (till: Till) => act(() => { void till.result.current.complete(); });
  /** Refused with this sentence: the cart, its payments and the stored orders as they were. */
  async function expectRefused({ order, till, onSaleCompleted }: Omit<Copy, 'till'> & { till: Till }, error: string, before: Sale['order'], orders = 1) {
    expect(till.result.current).toMatchObject({ error, saving: false });
    expect(till.result.current.order).toEqual(before);
    expect(await finished(order.id)).toHaveLength(orders);
    expect(onSaleCompleted).not.toHaveBeenCalled();
  }
  /** O reopened with no finished order, and this payment on it. */
  async function noSuccessor(status: 'pending' | 'authorized' = 'pending', options: Options = {}) {
    const order = await refused(), onSaleCompleted = vi.fn(async () => {}), till = mount({ onSaleCompleted, ...options });
    await reopen(order.id, { withoutCoupons: true });
    await resume(till, order.id);
    await act(async () => { await till.result.current.startTender('cash'); });
    let id!: string;
    act(() => { id = till.result.current.addTender(reader(status))!; });
    await settle();
    expect(till.result.current.order.payments).toMatchObject([{ reopened: true }, { id, status }]);
    return { order, till, onSaleCompleted, id };
  }

  it('IM the sentence for a payment in progress', () => { expect(SALE_FINISHED_ELSEWHERE_IN_MOTION).toBe(VOID_IT); });

  const switchAway = async (till: Till, to: string | null = null) => {
    let answer: string | null | undefined;
    await act(async () => { answer = await till.result.current.switchSale(to); });
    return answer;
  };
  /** Complete, switching away and a park with its resume all answer this, and change nothing. */
  async function expectAnswer(copy: Copy, sentence: string) {
    const { order, till } = copy, before = till.result.current.order;
    await complete(till);
    await expectRefused(copy, sentence, before);
    expect(till.result.current.stage).toMatchObject({ kind: 'tender' });
    expect(await switchAway(till)).toBe(sentence);
    expect(till.result.current).toMatchObject({ switching: false, saving: false, stage: { kind: 'tender' } });
    expect(till.result.current.order).toEqual(before);
    await park(till);
    await resume(till, order.id);
    expect(till.result.current.error).toBe(sentence);
    const kept = (sale: Sale['order']) => sale.payments.map(({ id, status, amountMinor }) => ({ id, status, amountMinor }));
    expect(kept(till.result.current.order)).toEqual(kept(before));
    expect(await finished(order.id)).toHaveLength(1);
  }

  it('IM row A1: a reader payment pending: void it, at Complete, switch and resume', async () => {
    const copy = await paidCopy([reader('pending')]);
    expect(copy.till.result.current.voidRefusal(copy.ids[0])).toBeUndefined();
    await expectAnswer(copy, VOID_IT);
  });

  it('IM row A2: a reader payment authorized, which this till cannot void: a manager, at Complete, switch and resume', async () => {
    const copy = await paidCopy([reader('authorized')]);
    expect(copy.till.result.current.voidRefusal(copy.ids[0])).toBe('not_voidable');
    await expectAnswer(copy, FINISHED_READER);
  });

  it('IM row A3: one reader payment authorized and one pending: void the pending one, then a manager', async () => {
    const copy = await paidCopy([reader('authorized', 100), reader('pending', 44)]), { till, ids } = copy;
    await expectAnswer(copy, VOID_IT);
    act(() => { expect(till.result.current.voidTender(ids[1])).toBe(true); });
    await act(async () => { await till.result.current.startTender('cash'); });
    await expectAnswer(copy, FINISHED_READER);
  });

  it('IM row A4: a reader payment authorized and cash taken: a manager, at Complete, switch and resume', async () => {
    await expectAnswer(await paidCopy([reader('authorized', 100), { method: 'cash', amountMinor: 44 }]), FINISHED_READER);
  });

  it('IM row A5: no finished order, a reader payment authorized: Complete, switch and resume as before', async () => {
    const copy = await noSuccessor('authorized'), { order, till, id } = copy, before = till.result.current.order;
    await complete(till);
    await expectRefused(copy, IN_MOTION, before, 0);
    expect(await switchAway(till)).toBe(IN_MOTION);
    expect(till.result.current.order).toEqual(before);
    await park(till);
    await resume(till, order.id);
    expect(till.result.current).toMatchObject({ error: null, order: { payments: [{ reopened: true }, { id, status: 'authorized' }] } });
  });

  it.each(['cancel', 'release'] as const)('IM row A6: %s a hold with another reader payment authorized: a manager, nothing sent', async (how) => {
    const copy = await holdCopy(how, [reader('authorized')]), before = copy.till.result.current.order;
    expect(await copy.end()).toEqual({ outcome: 'refused', error: FINISHED_READER });
    await copy.unchanged();
    await expectRefused(copy, FINISHED_READER, before);
  });

  it.each(['Complete', 'switch'])('IM row A7: a pending reader payment is authorized while %s reads: a manager', async (how) => {
    const copy = await paidCopy([reader('pending')]), { till, ids } = copy, { letIn, asked } = holdRead();
    let answer!: Promise<string | null | void>;
    act(() => { answer = how === 'Complete' ? till.result.current.complete() : till.result.current.switchSale(null); });
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    act(() => { expect(till.result.current.setTenderStatus(ids[0], 'authorized')).toBe(true); });
    const before = till.result.current.order;
    await act(async () => { letIn(); await answer; });
    if (how === 'Complete') await expectRefused(copy, FINISHED_READER, before);
    else expect(await answer).toBe(FINISHED_READER);
    expect(till.result.current).toMatchObject({ saving: false, switching: false });
    expect(till.result.current.order).toEqual(before);
  });

  it('IM row 3 cash taken and a card payment pending: void it first, then give the cash back', async () => {
    const copy = await paidCopy([{ method: 'cash', amountMinor: 44 }, reader('pending', 100)]), { order, till, ids } = copy, before = till.result.current.order;
    await complete(till);
    await expectRefused(copy, VOID_IT, before);
    await park(till);
    await resume(till, order.id);
    expect(till.result.current.error).toBe(VOID_IT);
    act(() => { expect(till.result.current.voidTender(ids[1])).toBe(true); });
    await complete(till);
    await expectRefused(copy, FINISHED_PAID, till.result.current.order);
  });

  it.each(['Complete', 'park and resume'])('IM row 4 the pending payment is voided, then %s: the copy cleared, one order', async (how) => {
    const copy = await paidCopy([reader('pending')]), { order, till, ids } = copy;
    await complete(till);
    expect(till.result.current.error).toBe(VOID_IT);
    expect(till.result.current.voidRefusal(ids[0])).toBeUndefined();
    act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
    if (how === 'Complete') { await complete(till); expect(till.result.current.error).toBe(FINISHED); }
    else { await park(till); await resume(till, order.id, FINISHED); }
    await expectCleared(copy);
    await sellNext(till);
  });

  it('IM row 5 the reader finishes the payment anyway: a manager, at Complete and at the resume, no second order', async () => {
    const copy = await paidCopy([reader('pending')]), { order, till, ids } = copy;
    await complete(till);
    expect(till.result.current.error).toBe(VOID_IT);
    act(() => { expect(till.result.current.setTenderStatus(ids[0], 'captured')).toBe(true); });
    await complete(till);
    await expectRefused(copy, FINISHED_READER, till.result.current.order);
    await park(till);
    await resume(till, order.id);
    expect(till.result.current).toMatchObject({ error: FINISHED_READER, order: { payments: [{ reopened: true }, { id: ids[0], status: 'captured' }] } });
  });

  it.each(moving)('IM row 6 no finished order, a card payment %s: Complete as before, the resume says nothing', async (status) => {
    const copy = await noSuccessor(status), { order, till, id } = copy;
    await complete(till);
    await expectRefused(copy, IN_MOTION, till.result.current.order, 0);
    await park(till);
    await resume(till, order.id);
    expect(till.result.current).toMatchObject({ error: null, order: { payments: [{ reopened: true }, { id, status }] } });
  });

  it('IM row 7 a sale that was never reopened: answered in the same tick, the orders not asked', async () => {
    const till = await ordinarySale('cash', [reader('pending', 360)]);
    await storeSuccessor(till.result.current.order.id);
    await settle();
    const asked = ordersAsked();
    press(till);
    expect(till.result.current).toMatchObject({ error: IN_MOTION, saving: false });
    await settle();
    expect(till.result.current).toMatchObject({ error: IN_MOTION, saving: false, order: { payments: [{ status: 'pending' }] } });
    expect(asked()).toBe(0);
  });

  // As S14: the second row is written by hand to hold the storeOrder half.
  it.each([['as the till opens it', {}], ['with a payment marked reopened', { reopened: true as const }]])('IM row 8 a store order %s: answered in the same tick, the orders not asked', async (_name, mark) => {
    const builder = createOrderBuilder({ currency, taxContext, storeOrder: { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' } });
    builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency } });
    builder.addPayment({ method: 'external', amountMinor: 1000, reference: 'Cash', storePaymentId: 'p1', locked: true, ...mark });
    builder.addPayment(reader('pending', 200));
    const { id } = builder.getSnapshot();
    await writeOrderDraft(db.order_drafts, builder.getSnapshot());
    await storeSuccessor(id);
    const till = mount({ capabilities: { orderCreate: 12, orderUpdate: 12 } as Options['capabilities'] }), asked = ordersAsked();
    await resume(till, id);
    expect(till.result.current.error).toBeNull();
    press(till);
    expect(till.result.current).toMatchObject({ error: IN_MOTION, saving: false });
    await settle();
    expect(asked()).toBe(0);
  });

  it('IM row 9 no orders option: answered in the same tick, the orders not asked', async () => {
    const copy = await paidCopy([reader('pending')], { options: { orders: undefined } }), { till } = copy, before = till.result.current.order, asked = ordersAsked();
    press(till);
    expect(till.result.current).toMatchObject({ error: IN_MOTION, saving: false });
    await settle();
    expect(asked()).toBe(0);
    await expectRefused(copy, IN_MOTION, before);
  });

  it('IM row 10 the read fails: said, nothing changed, and the next press works', async () => {
    const copy = await paidCopy([reader('pending')]), { order, till } = copy, before = till.result.current.order;
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    await complete(till);
    await expectRefused(copy, 'The sale could not be saved: disk gone', before);
    await complete(till);
    await expectRefused(copy, VOID_IT, before);
    await park(till);
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    await act(async () => { await expect(till.result.current.resume(order.id)).resolves.toBe(PARKED_SALE_UNCHECKED); });
    expect(await draftIds()).toEqual([order.id]);
    await resume(till, order.id);
    expect(till.result.current.error).toBe(VOID_IT);
  });

  /** O reopened with no finished order, in the tender stage. */
  async function unfinishedCopy(options: Options = {}) {
    const order = await refused(), onSaleCompleted = vi.fn(async (sale: PosOrder) => { await db.pos_orders.insert(sale); }), till = mount({ onSaleCompleted, ...options });
    await reopen(order.id, { withoutCoupons: true });
    await resume(till, order.id);
    await act(async () => { await till.result.current.startTender('cash'); });
    return { order, till, onSaleCompleted };
  }
  /** A press on Send. `asked`: every time the reader is asked; `answer` is what the reader says, returned as `collectTerminalLeg` reports it. */
  function send(till: Till, amountMinor = REST, mode: 'server' | 'manual' = 'server', cancelRequested?: () => boolean) {
    let say!: (result: CollectResult) => void, result!: ReturnType<Sale['collectTerminalLeg']>;
    const asked = vi.fn(() => new Promise<CollectResult>((resolve) => { say = resolve; }));
    const [cash] = defaultPaymentMethods(), method = { ...cash, id: 'card', kind: 'card', capture: { ...cash.capture, mode } } as typeof cash;
    act(() => { result = till.result.current.collectTerminalLeg({ driver: { ...createSimulatedDriver(), collect: asked }, method, amountMinor, transport: 'bluetooth', ...(cancelRequested ? { cancelRequested } : {}) }); });
    const answer = async (outcome: 'captured' | 'declined') => {
      let told!: Awaited<typeof result>;
      await act(async () => { say({ outcome, amountMinor: outcome === 'captured' ? amountMinor : null, providerRefs: { paymentIntentId: 'pi_new' }, receipt: {}, transport: 'bluetooth' }); told = await result; });
      return told;
    };
    return { asked, result, answer };
  }
  /** The copy with a card payment the reader still works on. `successor`: S is stored once the reader was asked. */
  async function collecting(successor: boolean) {
    const copy = await unfinishedCopy(), { answer } = send(copy.till);
    await settle();
    expect(copy.till.result.current.order.payments).toMatchObject([{ reopened: true }, { method: 'external', captureMode: 'server', status: 'pending', amountMinor: REST }]);
    if (successor) { await act(async () => { await storeSuccessor(copy.order.id); }); await settle(); }
    return { ...copy, answer };
  }

  it.each([['a finished order', true], ['no finished order', false]] as const)('IM row 11 %s: the reader answers while Complete reads: recorded, and the sentence fits the sale after it', async (_name, successor) => {
    const copy = await collecting(successor), { order, till, answer } = copy, { letIn, asked } = holdRead();
    let first!: Promise<void>, second!: Promise<void>;
    act(() => { first = till.result.current.complete(); second = till.result.current.complete(); });
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await answer('captured')).toMatchObject({ outcome: 'captured' });
    expect(till.result.current.order.payments[1]).toMatchObject({ status: 'captured', paymentIntentId: 'pi_new', takenAt: expect.any(String) });
    let third!: Promise<void>;
    act(() => { third = till.result.current.complete(); });
    const before = till.result.current.order;
    await act(async () => { letIn(); await Promise.all([first, second, third]); });
    expect(asked).toHaveBeenCalledTimes(1);
    expect(till.result.current).toMatchObject({ error: successor ? FINISHED_READER : null, saving: false, stage: { kind: 'tender' }, order: before });
    expect(await finished(order.id)).toHaveLength(successor ? 1 : 0);
    expect(copy.onSaleCompleted).not.toHaveBeenCalled();
    if (successor) return;
    await complete(till);
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    expect(copy.onSaleCompleted).toHaveBeenCalledTimes(1);
  });

  it('IM row 11 the reader declines while Complete reads: recorded, and the copy is cleared under the lock', async () => {
    const copy = await collecting(true), { till, answer } = copy, { letIn } = holdRead();
    press(till);
    await settle();
    expect(await answer('declined')).toMatchObject({ outcome: 'failed' });
    expect(till.result.current.order.payments[1].status).toBe('failed');
    await act(async () => { letIn(); });
    await settle();
    expect(till.result.current.error).toBe(FINISHED);
    await expectCleared(copy);
    await sellNext(till);
  });

  it.each(['voided', 'left pending'])('IM row 11 the payment %s and the sale parked while Complete reads: the late answer changes nothing', async (how) => {
    const { order, till, ids } = await paidCopy([reader('pending')]), { letIn } = holdRead();
    press(till);
    await settle();
    if (how === 'voided') act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
    await park(till);
    const { id } = till.result.current.order;
    await act(async () => { letIn(); });
    await settle();
    expect(till.result.current).toMatchObject({ error: null, saving: false, order: { id, lineItems: [] } });
    expect(await draftIds()).toEqual([order.id]);
  });

  it.each(['cancel', 'release'] as const)('IM row 12 %s a hold with another card payment pending: void it, nothing sent', async (how) => {
    const copy = await holdCopy(how, [reader('pending')]), before = copy.till.result.current.order;
    expect(await copy.end()).toEqual({ outcome: 'refused', error: VOID_IT });
    await copy.unchanged();
    await expectRefused(copy, VOID_IT, before);
  });

  /** The copy after its reopened hold was cancelled there, so nothing on it is paid, with a card payment for all of it. */
  async function unpaidCopy() {
    const copy = await holdCopy('cancel'), { till, driver } = copy;
    await beforeSuccessor(copy.order.id, async () => {
      await act(async () => { await till.result.current.cancelReopenedHold({ legId: holdId, driver }); });
      await settle();
      await act(async () => { await till.result.current.startTender('cash'); });
      act(() => { till.result.current.addTender(reader('pending', till.result.current.order.totalMinor)); });
    });
    await settle();
    expect(till.result.current.order).toMatchObject({ paidMinor: 0, payments: [{ id: holdId, status: 'voided' }, { status: 'pending' }] });
    return copy;
  }

  it.each([['partly paid by the reopened payment', () => paidCopy([reader('pending')])], ['with nothing paid', unpaidCopy]] as [string, () => Promise<Copy>][])(
    'IM row 13 switching away from the copy %s: void it, nothing changed', async (_name, make) => {
      const copy = await make(), before = copy.till.result.current.order;
      expect(await switchAway(copy.till)).toBe(VOID_IT);
      expect(copy.till.result.current).toMatchObject({ switching: false, saving: false, order: before });
      expect(await finished(copy.order.id)).toHaveLength(1);
    });

  it('IM row 13 the read fails, or there is no finished order: refused as before', async () => {
    const copy = await unpaidCopy(), before = copy.till.result.current.order;
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    expect(await switchAway(copy.till)).toBe(IN_MOTION);
    await beforeSuccessor(copy.order.id, async () => { expect(await switchAway(copy.till)).toBe(IN_MOTION); });
    expect(copy.till.result.current.order).toEqual(before);
  });

  it('IM row 13 a reopened sale that no order finished: the payment in motion refuses', async () => {
    expect(await switchAway((await noSuccessor()).till)).toBe(IN_MOTION);
  });

  it('IM row 13 the reader answers while the switch reads: recorded', async () => {
    const { till, answer } = await collecting(true), { letIn } = holdRead();
    let switched!: Promise<string | null>;
    act(() => { switched = till.result.current.switchSale(null); });
    await settle();
    expect(await answer('captured')).toMatchObject({ outcome: 'captured' });
    const before = till.result.current.order;
    await act(async () => { letIn(); await switched; });
    expect(await switched).toBe(FINISHED_READER);
    expect(till.result.current.order).toEqual(before);
  });

  it('IM row 13 the payment voided and the sale parked while the switch reads: the new cart is left alone', async () => {
    const { order, till, ids } = await paidCopy([reader('pending')]), { letIn } = holdRead();
    let switched!: Promise<string | null>;
    act(() => { switched = till.result.current.switchSale(null); });
    await settle();
    act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
    await park(till);
    const { id } = till.result.current.order;
    await act(async () => { letIn(); await switched; });
    expect(await switched).toBe(SALE_SAVING);
    expect(till.result.current).toMatchObject({ error: null, saving: false, switching: false, order: { id, lineItems: [] } });
    expect(await draftIds()).toEqual([order.id]);
  });

  // No screen writes a locked payment on a sale that is not a store order; this holds the rule's `locked` half.
  it('IM a locked payment in motion does not count: the reader payment is what is asked', async () => {
    const { order, till } = await paidCopy([reader()]);
    await park(till);
    const doc = (await db.order_drafts.findOne(order.id).exec())!, saved = JSON.parse(doc.get('data'));
    await doc.incrementalPatch({ data: JSON.stringify({ ...saved, payments: [...saved.payments, { ...reader('pending', 1), id: uuidv7(), locked: true }] }) });
    await resume(till, order.id);
    expect(till.result.current.order.payments).toMatchObject([{ reopened: true }, reader(), { locked: true, status: 'pending' }]);
    expect(till.result.current.error).toBe(FINISHED_READER);
  });

  // FE: `finishedElsewhere`, what Complete would say, shown without a press.
  const OPEN = 'This sale was already finished as another order, so take no payment here. Park this sale and resume it to clear it.';
  const told = (till: Till) => till.result.current.finishedElsewhere;
  /** S now holds this payment too, under its own id. `held`: what else S stored of it. */
  async function heldBySuccessor(saleId: string, id: string, held: Partial<PosOrder['payments'][number]> = {}) {
    const doc = (await db.pos_orders.findOne({ selector: { saleId } }).exec())!;
    await act(async () => { await doc.incrementalModify((data) => { data.payments = [...data.payments, { ...data.payments[0], ...held, id }]; return data; }); });
    await settle();
  }
  /** All that a sentence may never change. */
  async function everything({ order, till }: Copy) {
    const { order: sale, error, saving, stage, switching } = till.result.current;
    return { sale, error, saving, stage, switching, drafts: (await db.order_drafts.find().exec()).map((row) => row.toJSON()),
      stored: (await db.pos_orders.find().exec()).map((row) => row.toJSON()).filter((row) => row.saleId !== order.id || row.id === order.id) };
  }
  /** S is stored while the copy is open: the sentence appears, and nothing else changes. */
  async function expectTold(copy: Copy, sentence: string) {
    let before!: Awaited<ReturnType<typeof everything>>;
    await beforeSuccessor(copy.order.id, async () => { await settle(); expect(told(copy.till)).toBeNull(); before = await everything(copy); });
    await settle();
    expect(told(copy.till)).toBe(sentence);
    expect(await everything(copy)).toEqual(before);
    expect(copy.onSaleCompleted).not.toHaveBeenCalled();
  }
  /** Complete says what the field said, and the field stays. */
  async function expectCompleteSays(copy: Copy, sentence: string) {
    const before = copy.till.result.current.order;
    expect(told(copy.till)).toBe(sentence);
    await complete(copy.till);
    await expectRefused(copy, sentence, before);
    expect(told(copy.till)).toBe(sentence);
  }

  it('FE the sentence for a copy that holds nothing to give back', () => { expect(SALE_FINISHED_ELSEWHERE_OPEN).toBe(OPEN); });

  it('FE row 1 only the reopened payment, and S arrives: take no payment here', async () => {
    const copy = await copyInCart();
    await expectTold(copy, OPEN);
    await complete(copy.till);
    expect(copy.till.result.current.error).toBe(FINISHED);
    expect(told(copy.till)).toBeNull();
    await expectCleared(copy);
  });

  it.each([
    ['row 2 a reader payment pending', [reader('pending')], VOID_IT],
    ['row 3 a reader payment authorized', [reader('authorized')], FINISHED_READER],
    ['row 4 cash taken on the copy', [newCash], FINISHED_PAID],
    ['row 5 a reader payment captured', [reader('captured')], FINISHED_READER],
  ] as [string, Tender[], string][])('FE %s, and S arrives: told at once, nothing changed, and Complete says the same', async (_name, tenders, sentence) => {
    const copy = await paidCopy(tenders);
    await expectTold(copy, sentence);
    await expectCompleteSays(copy, sentence);
  });

  it.each(['Complete', 'park and resume'])('FE row 6 S holds the pending payment too, then %s: never "void it", the copy cleared, no second order', async (how) => {
    const copy = await paidCopy([reader('pending')]), { order, till, ids } = copy;
    expect(told(till)).toBe(VOID_IT);
    await heldBySuccessor(order.id, ids[0]);
    expect(told(till)).toBe(OPEN);
    if (how === 'Complete') { await complete(till); expect(till.result.current.error).toBe(FINISHED); }
    else { await park(till); await resume(till, order.id, FINISHED); }
    await expectCleared(copy);
  });

  const onReader = (amountMinor: number) => ({ method: 'external', captureMode: 'server', amountMinor }) as const;
  it.each([
    ['row 2 a captured reader payment', reader()],
    ['row 3 timed cash', newCash],
    ['row 4 a pending reader payment', reader('pending')],
  ] as [string, Tender][])('FE resume %s that S holds too: the parked copy is cleared, the live cart as it was', async (_name, tender) => {
    const copy = await paidCopy([tender]), { order, till, ids } = copy, { takenAt } = till.result.current.order.payments[1];
    await park(till);
    if (tender.method === 'cash') {
      expect(takenAt).toEqual(expect.any(String));
      await heldBySuccessor(order.id, uuidv7(), { takenAt, amountMinor: REST });
    } else await heldBySuccessor(order.id, ids[0], onReader(REST));
    const live = till.result.current.order;
    expect(await draftIds()).toEqual([order.id]);
    await resume(till, order.id, FINISHED);
    expect(till.result.current.order).toEqual(live);
    expect(till.result.current.error).toBeNull();
    await expectCleared(copy);
  });

  it('FE resume row 5 a captured reader payment that S holds too, and new cash that S does not hold: opens, give the cash back', async () => {
    const { order, till, ids, onSaleCompleted } = await paidCopy([reader('captured', 100), { method: 'cash', amountMinor: 44 }]);
    await park(till);
    await heldBySuccessor(order.id, ids[0], onReader(100));
    await resume(till, order.id);
    expect(till.result.current).toMatchObject({ error: FINISHED_PAID, order: { payments: [{ reopened: true }, { id: ids[0], amountMinor: 100 }, { id: ids[1], amountMinor: 44 }] } });
    expect(await draftIds()).toEqual([order.id]);
    expect(await finished(order.id)).toHaveLength(1);
    expect(onSaleCompleted).not.toHaveBeenCalled();
  });

  it.each([
    ['row 7 S holds the pending payment, and cash was taken here', { method: 'cash', amountMinor: 44 }, FINISHED_PAID],
    ['row 8 S holds one pending payment and not the other', reader('pending', 44), VOID_IT],
  ] as [string, Tender, string][])('FE %s: the other payment decides, and Complete says the same', async (_name, tender, sentence) => {
    const copy = await paidCopy([reader('pending', 100), tender]);
    await heldBySuccessor(copy.order.id, copy.ids[0]);
    await expectCompleteSays(copy, sentence);
  });

  it.each(['voided', 'declined'])('FE row 9 the new payment was %s: nothing to give back, told in the same render', async (how) => {
    const { till, ids } = await paidCopy([reader('pending')]);
    expect(told(till)).toBe(VOID_IT);
    act(() => { expect(how === 'voided' ? till.result.current.voidTender(ids[0]) : till.result.current.setTenderStatus(ids[0], 'failed')).toBe(true); });
    expect(told(till)).toBe(OPEN);
  });

  it('FE row 10 no order finished it: nothing told, before and after Complete', async () => {
    const { till } = await noSuccessor();
    await complete(till);
    await settle();
    expect(seen.map((row) => row.told)).toEqual(seen.map(() => null));
  });

  it('FE row 10 the refused order stored with its own id as saleId is not another order: nothing told', async () => {
    const { order, till } = await noSuccessor();
    await act(async () => { await db.pos_orders.findOne(order.id).exec().then((doc) => doc!.incrementalPatch({ saleId: order.id })); });
    await settle();
    expect(told(till)).toBeNull();
    expect(seen.map((row) => row.told)).toEqual(seen.map(() => null));
  });

  it('FE row 11 S arrives while the reader works: told without a call on the sale, and the reader answer is recorded', async () => {
    const { order, till, answer } = await collecting(false), before = till.result.current.order;
    expect(told(till)).toBeNull();
    await act(async () => { await storeSuccessor(order.id); });
    await settle();
    expect(till.result.current).toMatchObject({ finishedElsewhere: VOID_IT, error: null, saving: false });
    expect(till.result.current.order).toBe(before);
    expect(await answer('captured')).toMatchObject({ outcome: 'captured' });
    expect(till.result.current.order.payments[1]).toMatchObject({ status: 'captured', paymentIntentId: 'pi_new', takenAt: expect.any(String) });
    expect(told(till)).toBe(FINISHED_READER);
  });

  it('FE row 12 a sale that was never reopened: nothing told, the orders never queried', async () => {
    const query = vi.spyOn(db.pos_orders.storageInstance, 'query'), till = await ordinarySale('cash', [{ method: 'cash', amountMinor: 100 }]);
    await storeSuccessor(till.result.current.order.id);
    await settle();
    expect(told(till)).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('FE row 12 a store order with a payment marked reopened: nothing told, the orders never queried', async () => {
    const builder = createOrderBuilder({ currency, taxContext, storeOrder: { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' } });
    builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency } });
    builder.addPayment({ method: 'external', amountMinor: 1000, reference: 'Cash', storePaymentId: 'p1', locked: true, reopened: true });
    const { id } = builder.getSnapshot();
    await writeOrderDraft(db.order_drafts, builder.getSnapshot());
    const query = vi.spyOn(db.pos_orders.storageInstance, 'query'), till = mount({ capabilities: { orderCreate: 12, orderUpdate: 12 } as Options['capabilities'] });
    await resume(till, id);
    await storeSuccessor(id);
    await settle();
    expect(told(till)).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('FE row 12 no orders option: nothing told, the orders never queried', async () => {
    const { order, till } = await paidCopy([newCash], { options: { orders: undefined } }), query = vi.spyOn(db.pos_orders.storageInstance, 'query');
    await act(async () => { await storeSuccessor(order.id); });
    await settle();
    expect(told(till)).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  /** A reopened sale in the cart that no order finished yet; this till finishes it itself. */
  async function ownSale(options: Options) {
    const order = await refused(), till = mount(options);
    await reopen(order.id);
    await resume(till, order.id);
    await settle();
    seen.length = 0;
    return { order, till };
  }
  const neverTold = () => { expect(seen.length).toBeGreaterThan(0); expect(seen.filter((row) => row.told !== null)).toEqual([]); };

  it('FE row 13 this till finishes the copy itself: nothing told in any render, from the press to the receipt and the next sale', async () => {
    let letIn!: () => void;
    const held = new Promise<void>((resolve) => { letIn = resolve; });
    const { order, till } = await ownSale({ onSaleCompleted: async (sale) => { await db.pos_orders.insert(sale); await held; } });
    press(till);
    await settle();
    expect(await finished(order.id)).toHaveLength(1);
    expect(till.result.current).toMatchObject({ saving: true, order: { id: order.id } });
    neverTold();
    await act(async () => { letIn(); });
    await settle();
    expect(till.result.current).toMatchObject({ saving: false, stage: { kind: 'receipt' }, order: { id: order.id } });
    expect(await finished(order.id)).toHaveLength(1);
    act(() => { till.result.current.newSale(); });
    await settle();
    expect(till.result.current.stage.kind).toBe('cart');
    neverTold();
  });

  it('FE row 13 the save fails after its order is stored: nothing told, and Retry ends on the receipt', async () => {
    const onSaleCompleted = vi.fn(async (_sale: PosOrder) => {}).mockImplementationOnce(async (sale) => { await db.pos_orders.insert(sale); throw new Error('printer gone'); });
    const { order, till } = await ownSale({ onSaleCompleted });
    await complete(till);
    await settle();
    expect(till.result.current).toMatchObject({ error: 'The sale could not be saved: printer gone', saving: true, canContinue: false, stage: { kind: 'cart' } });
    expect(await finished(order.id)).toHaveLength(1);
    neverTold();
    await complete(till);
    await settle();
    expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
    neverTold();
  });

  it('FE row 13 the failed save is confirmed stored: nothing told before canContinue, with it, and after Continue', async () => {
    let confirm!: (stored: boolean) => void;
    const { order, till } = await ownSale({ isStored: () => new Promise<boolean>((resolve) => { confirm = resolve; }),
      onSaleCompleted: async (sale) => { await db.pos_orders.insert(sale); throw new Error('printer gone'); } });
    await complete(till);
    await settle();
    expect(till.result.current).toMatchObject({ saving: true, canContinue: false });
    await act(async () => { confirm(true); });
    await settle();
    expect(till.result.current).toMatchObject({ saving: true, canContinue: true, order: { id: order.id } });
    expect(await finished(order.id)).toHaveLength(1);
    act(() => { till.result.current.continueSale(); });
    await settle();
    expect(till.result.current.order.id).not.toBe(order.id);
    neverTold();
  });

  it.each(['the first read', 'a later read'])('FE row 14 %s of the live query fails: nothing told, nothing thrown, and Complete still answers', async (which) => {
    const copy = await copyInCart({ release: 'before', copy: { withoutCoupons: true } }), { order, till } = copy, storage = db.pos_orders.storageInstance;
    const sale = JSON.parse((await db.order_drafts.findOne(order.id).exec())!.get('data')), query = storage.query.bind(storage);
    // The draft holds a payment of its own, so resume opens it.
    await db.order_drafts.findOne(order.id).exec().then((doc) => doc!.incrementalPatch({ data: JSON.stringify({ ...sale, payments: [...sale.payments, { ...newCash, id: uuidv7(), takenAt: '2026-12-23T10:00:00.000Z' }] }) }));
    let reads = 0;
    const good = which === 'the first read' ? 1 : 2, asked = vi.spyOn(storage, 'query').mockImplementation(async (prepared) => { if (++reads > good) throw new Error('disk gone'); return query(prepared); });
    await resume(till, order.id);
    await settle();
    expect(till.result.current.error).toBe(FINISHED_PAID);
    if (which === 'a later read') {
      expect(told(till)).toBe(FINISHED_PAID);
      await act(async () => { await refused(); });
      await settle();
    }
    expect(reads).toBe(good + 1);
    expect(told(till)).toBeNull();
    asked.mockRestore();
    await complete(till);
    expect(till.result.current).toMatchObject({ error: FINISHED_PAID, saving: false });
  });

  /** A copy that was told, a second reopened sale that no order finished, and every render from here on. */
  async function toldCopy() {
    const other = await refused();
    await reopen(other.id, { withoutCoupons: true });
    const copy = await copyInCart();
    await settle();
    expect(told(copy.till)).toBe(OPEN);
    seen.length = 0;
    return { ...copy, other };
  }
  it.each([
    ['New', async (till) => { await switchAway(till); }],
    ['Park', park],
    ['Switch to another reopened sale', async (till, other) => { expect(await switchAway(till, other)).toBeNull(); }],
    ['Park, then Resume of another reopened sale', async (till, other) => { await park(till); await resume(till, other); }],
  ] as [string, (till: Till, other: string) => Promise<void>][])('FE row 15 %s: nothing told of the new cart from its first render, and its own S is', async (_name, leave) => {
    const { order, other, till } = await toldCopy();
    await leave(till, other.id);
    await settle();
    const next = seen.filter((row) => row.id !== order.id);
    expect(next.length).toBeGreaterThan(0);
    expect(next.filter((row) => row.told !== null)).toEqual([]);
    if (till.result.current.order.id !== other.id) return;
    await act(async () => { await storeSuccessor(other.id); });
    await settle();
    expect(told(till)).toBe(OPEN);
  });

  it('FE row 15 the live query is closed when the sale changes, and on unmount', async () => {
    const { order, till } = await toldCopy(), query = vi.spyOn(db.pos_orders.storageInstance, 'query');
    await park(till);
    await act(async () => { await refused(); });
    await settle();
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();
    const again = await noSuccessor(), later = vi.spyOn(db.pos_orders.storageInstance, 'query');
    expect(again.order.id).not.toBe(order.id);
    again.till.unmount();
    await refused();
    await settle();
    expect(later).not.toHaveBeenCalled();
  });

  /** A close of this register starts now, and never ends. */
  const startClosing = () => closingByRegister.set(registerId, new Map([[db, new Promise(() => {}) as never]]));

  it('IM closing a close starts while Complete reads and the payment was voided: refused, the copy and its draft still there', async () => {
    const copy = await paidCopy([reader('pending')]), { order, till, ids } = copy, { letIn, asked } = holdRead();
    press(till);
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
    await settle();
    const before = till.result.current.order;
    startClosing();
    try {
      await act(async () => { letIn(); });
      await settle();
      await expectRefused(copy, REGISTER_CLOSING, before);
      expect(await draftIds()).toEqual([order.id]);
    } finally { closingByRegister.delete(registerId); }
  });

  it('IM closing a close starts while the switch reads: refused, nothing parked', async () => {
    const { order, till, ids } = await paidCopy([reader('pending')]), { letIn, asked } = holdRead();
    let switched!: Promise<string | null>;
    act(() => { switched = till.result.current.switchSale(null); });
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    // Given back meanwhile, and back in the cart. Without the check the sale would be parked while the close runs.
    act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
    act(() => { till.result.current.cancelTender(); });
    await settle();
    const before = till.result.current.order, drafts = (await db.order_drafts.find().exec()).map((row) => row.toJSON());
    startClosing();
    try {
      await act(async () => { letIn(); await switched; });
      expect(await switched).toBe(REGISTER_CLOSING);
      expect(till.result.current).toMatchObject({ saving: false, switching: false, order: { id: order.id } });
      expect(till.result.current.order).toEqual(before);
      expect((await db.order_drafts.find().exec()).map((row) => row.toJSON())).toEqual(drafts);
    } finally { closingByRegister.delete(registerId); }
  });

  // HELD: a payment S holds too is never voided, and no more is asked for on a sale S finished.
  const CARD_IN_PROGRESS = 'A card payment is still in progress. Finish or cancel it before starting a new sale.';
  const partCash: Tender = { method: 'cash', amountMinor: 44 };
  type Paid = Copy & { ids: string[] };
  /** S holds these payments of the copy too, as finalize stores them: a reader payment under its own id, cash under a new one with the same time. */
  async function holdToo({ order, till }: Copy, ids: string[]) {
    for (const id of ids) {
      const { method, captureMode, amountMinor, takenAt } = till.result.current.order.payments.find((leg) => leg.id === id)!;
      if (captureMode === 'server') await heldBySuccessor(order.id, id, onReader(amountMinor));
      else { expect(takenAt).toEqual(expect.any(String)); await heldBySuccessor(order.id, uuidv7(), { method: method as 'cash', amountMinor, takenAt }); }
    }
  }
  /** Leaving the sale answers this, and the live sale, the drafts and the stored orders are as they were. */
  async function expectStays(copy: Copy, leave: 'switchSale' | 'newSale' | 'closeSale', sentence: string) {
    const all = async () => { const { error: _, ...rest } = await everything(copy); return { ...rest, successors: await finished(copy.order.id) }; };
    const before = await all(), { result } = copy.till;
    let answer: string | null | undefined;
    if (leave === 'switchSale') answer = await switchAway(copy.till);
    else act(() => { if (leave === 'closeSale') answer = result.current.closeSale(); else result.current.newSale(); });
    if (leave === 'newSale') answer = result.current.error;
    await settle();
    expect(answer).toBe(sentence);
    expect(await all()).toEqual(before);
    expect(copy.onSaleCompleted).not.toHaveBeenCalled();
  }
  /** Nothing captured on the copy: its reopened hold was cancelled, and a reader payment for all of it is pending. */
  const unpaid = async (): Promise<Paid> => { const copy = await unpaidCopy(); return { ...copy, ids: [copy.till.result.current.order.payments[1].id] }; };
  /** The switch parks the sale with every payment on it, and an empty sale is in the cart. */
  async function expectParks(copy: Omit<Copy, 'till'> & { till: Till }) {
    const { order: sale } = copy.till.result.current;
    expect(await switchAway(copy.till)).toBeNull();
    expect(copy.till.result.current).toMatchObject({ stage: { kind: 'cart' }, switching: false, saving: false, order: { lineItems: [], payments: [] } });
    expect(await draftIds()).toEqual([sale.id]);
    expect(await savedPayments(sale.id)).toEqual(JSON.parse(JSON.stringify(sale.payments)));
    expect(copy.onSaleCompleted).not.toHaveBeenCalled();
  }
  /** The copy, the payments of it that S holds, the sentence shown with S (the switch parks a copy S holds whole), and the switch's answer without S (null: parked). */
  const leaving: [string, () => Promise<Paid>, boolean, string, string | null][] = [
    ['row 8 a pending reader payment held, nothing captured here', unpaid, true, OPEN, IN_MOTION],
    ['row 9 cash and a pending reader payment, both held', () => paidCopy([partCash, reader('pending', 100)]), true, OPEN, IN_MOTION],
    ['row 10 cash held', () => paidCopy([partCash]), true, OPEN, null],
    ['row 11 cash not held', () => paidCopy([partCash]), false, FINISHED_PAID, null],
    ['row 12 a pending reader payment not held', () => paidCopy([reader('pending')]), false, VOID_IT, IN_MOTION],
  ];

  it.each(leaving)('HELD %s: what switchSale says', async (_name, make, held, sentence) => {
    const copy = await make();
    if (held) await holdToo(copy, copy.ids);
    expect(copy.till.result.current.heldElsewhere).toEqual(held ? copy.ids : []);
    expect(told(copy.till)).toBe(sentence);
    if (held) await expectParks(copy); else await expectStays(copy, 'switchSale', sentence);
  });

  it.each(leaving.flatMap(([name, make, held, , before]) => (['the read fails', 'no finished order'] as const).map((why) => [name, why, make, held, before] as const)))(
    'HELD row 13 of %s: %s: as any other sale', async (_name, why, make, held, before) => {
      const copy = await make(), leave = () => before === null ? expectParks(copy) : expectStays(copy, 'switchSale', before);
      if (held) await holdToo(copy, copy.ids);
      if (why === 'the read fails') {
        const query = vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
        await leave();
        expect(query).toHaveBeenCalled();
      } else await beforeSuccessor(copy.order.id, async () => {
        await settle();
        expect(copy.till.result.current.heldElsewhere).toEqual([]);
        await leave();
      });
    });

  it.each(['before the switch', 'while the switch reads'])('HELD row 14 everything paid %s, and S holds it: parked and switched, then cleared', async (when) => {
    const copy = await paidCopy([when === 'before the switch' ? newCash : reader('pending')]), { order, till, ids } = copy;
    await holdToo(copy, ids);
    act(() => { till.result.current.cancelTender(); });
    if (when === 'before the switch') expect(await switchAway(till)).toBeNull();
    else {
      const { letIn, asked } = holdRead();
      let switched!: Promise<string | null>;
      act(() => { switched = till.result.current.switchSale(null); });
      await settle();
      expect(asked).toHaveBeenCalledTimes(1);
      act(() => { expect(till.result.current.setTenderStatus(ids[0], 'captured')).toBe(true); });
      expect(till.result.current).toMatchObject({ stage: { kind: 'cart' }, order: { balanceDueMinor: 0 } });
      await act(async () => { letIn(); await switched; });
      expect(await switched).toBeNull();
    }
    expect(till.result.current.order).toMatchObject({ lineItems: [], payments: [] });
    expect(await draftIds()).toEqual([order.id]);
    expect(await savedPayments(order.id)).toMatchObject([{ reopened: true }, { id: ids[0], amountMinor: REST }]);
    await resume(till, order.id, FINISHED);
    await expectCleared(copy);
  });

  // SPP: switchSale parks a part-paid sale. These rows need S, another order that finished the sale.
  const NOT_PARKED = 'Finish or cancel the payment before parking the sale', IN_TENDER = 'Finish or cancel the payment before switching sales';
  const PARTIAL = 'The reader took a different amount on this payment. Void or refund what it took before trying again.';
  const stages = ['cart', 'tender'] as const;
  const inStage = async ({ till }: Pick<Copy, 'till'>, stage: 'cart' | 'tender') => {
    if (stage === 'cart') act(() => { till.result.current.cancelTender(); });
    await settle();
    expect(till.result.current.stage.kind).toBe(stage);
  };

  it('SPP row 6 a reader collect starts while the switch reads: refused as park() is, nothing changed', async () => {
    const copy = await unfinishedCopy(), { till } = copy, { letIn } = holdRead();
    let switched!: Promise<string | null>;
    act(() => { switched = till.result.current.switchSale(null); });
    await settle();
    const { answer } = send(till);
    await settle();
    const before = await everything(copy);
    await act(async () => { letIn(); await switched; });
    expect(await switched).toBe(NOT_PARKED);
    expect(await everything(copy)).toEqual(before);
    expect(await answer('captured')).toMatchObject({ outcome: 'captured' });
  });

  it('SPP row 6 a reader collect runs and S holds its payment: refused all the same', async () => {
    const copy = await collecting(true);
    await heldBySuccessor(copy.order.id, copy.till.result.current.order.payments[1].id, onReader(REST));
    expect(told(copy.till)).toBe(OPEN);
    await expectStays(copy, 'switchSale', NOT_PARKED);
  });

  it.each(stages.flatMap((stage) => [[stage, true, PARTIAL], [stage, false, VOID_IT]] as const))('SPP row 7 %s, an unresolved partial charge, S holds it: %s', async (stage, held, sentence) => {
    const copy = await paidCopy([reader('pending')]), { till, ids } = copy;
    if (held) await holdToo(copy, ids);
    act(() => { expect(till.result.current.markPartialTender(ids[0], { chargedMinor: 90, status: 'captured', providerRefs: { transaction: 123 } })).toBe(true); });
    await settle();
    await inStage(copy, stage);
    await expectStays(copy, 'switchSale', sentence);
  });

  it.each(stages.flatMap((stage) => ([['the rest', REST, false], ['a part', 50, false], ['a part beside cash S holds', 50, true]] as const).map((row) => [stage, ...row] as const)))(
    'SPP row 10 %s, a pre-fill for %s, everything else on S: refused, never parked as a taken payment', async (stage, _name, amountMinor, withCash) => {
      const copy = await paidCopy(withCash ? [partCash] : []);
      await holdToo(copy, copy.ids);
      await inStage(copy, stage);
      await takenBefore(copy.order.id, async () => { act(() => { copy.till.result.current.setTender({ method: 'external', amountMinor }); }); });
      expect(copy.till.result.current).toMatchObject({ stage: { kind: stage }, order: { payments: [{ reopened: true }, ...(withCash ? [partCash] : []), { method: 'external', amountMinor }] } });
      await expectStays(copy, 'switchSale', IN_TENDER);
    });

  it.each(stages.flatMap((stage) => ([
    ["only the reopened sale's own payment", []], ['cash S holds', [partCash]], ['a pending reader payment S holds', [reader('pending')]], ['all of it paid with cash S holds', [newCash]],
  ] as [string, Tender[]][]).map((row) => [stage, ...row] as const)))('SPP row 14 %s, %s: parked, and cleared when it is opened again', async (stage, _name, tenders) => {
    const copy = await paidCopy(tenders);
    await holdToo(copy, copy.ids);
    await inStage(copy, stage);
    await expectParks(copy);
    expect(await switchAway(copy.till, copy.order.id)).toBe(FINISHED);
    await expectCleared(copy);
  });

  it.each(stages.flatMap((stage) => ([
    ['row 15 cash', [partCash], FINISHED_PAID], ['row 15 a reader payment', [reader()], FINISHED_READER],
    ['row 16 a pending reader payment', [reader('pending')], VOID_IT], ['row 16 cash and a pending reader payment', [partCash, reader('pending', 100)], VOID_IT],
  ] as [string, Tender[], string][]).map((row) => [stage, ...row] as const)))('SPP %s, %s taken here and not on S: the way out, nothing changed', async (stage, _name, tenders, sentence) => {
    const copy = await paidCopy(tenders);
    await inStage(copy, stage);
    await expectStays(copy, 'switchSale', sentence);
  });

  it.each(stages.flatMap((stage) => [[stage, 'cash', partCash, null], [stage, 'a pending reader payment', reader('pending'), IN_MOTION]] as const))(
    'SPP row 17 %s, the read of the other orders fails, %s: as without S', async (stage, _name, tender, sentence) => {
      const copy = await paidCopy([tender]);
      await inStage(copy, stage);
      vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
      if (sentence === null) await expectParks(copy); else await expectStays(copy, 'switchSale', sentence);
    });

  it('SPP row 2 cash taken while the switch reads: parked with it', async () => {
    const copy = await unfinishedCopy(), { till, order } = copy, { letIn } = holdRead();
    let switched!: Promise<string | null>, id!: string | null;
    act(() => { switched = till.result.current.switchSale(null); });
    await settle();
    act(() => { id = till.result.current.addTender(partCash); });
    await act(async () => { letIn(); await switched; });
    expect(await switched).toBeNull();
    expect(await savedPayments(order.id)).toMatchObject([{ reopened: true }, { id, ...partCash }]);
  });

  it('SPP row 25 a completion kept for a retry, and S arrives: refused, nothing changed', async () => {
    const copy = await unfinishedCopy({ onSaleCompleted: vi.fn().mockRejectedValueOnce(new Error('Storage full')) });
    act(() => { copy.till.result.current.addTender(newCash); });
    await complete(copy.till);
    await act(async () => { await storeSuccessor(copy.order.id); });
    await settle();
    expect(copy.till.result.current).toMatchObject({ saving: true, stage: { kind: 'tender' } });
    await expectStays(copy, 'switchSale', SALE_SAVING);
  });

  describe.each(['newSale', 'closeSale'] as const)('%s', (leave) => {
    it('HELD row 15 cash that S holds: take no payment, park and resume', async () => {
      const copy = await paidCopy([partCash]);
      await holdToo(copy, copy.ids);
      await expectStays(copy, leave, OPEN);
    });

    it.each([['held', OPEN], ['not held', VOID_IT]])('HELD row 16 a pending reader payment, %s', async (held, sentence) => {
      const copy = await paidCopy([reader('pending')]);
      if (held === 'held') await holdToo(copy, copy.ids);
      await expectStays(copy, leave, sentence);
    });

    it.each([
      ['cash', partCash, PARTLY_PAID],
      ['a pending reader payment', reader('pending'), leave === 'newSale' ? CARD_IN_PROGRESS : PARTLY_PAID],
    ] as [string, Tender, string][])('HELD row 17 %s and no finished order: as before', async (_name, tender, sentence) => {
      const copy = await paidCopy([tender]);
      await beforeSuccessor(copy.order.id, async () => { await settle(); await expectStays(copy, leave, sentence); });
    });
  });

  it('HELD row 18 two orders finished the sale and only the second holds the cash: nothing to give back', async () => {
    const { order, till, ids } = await paidCopy([partCash]), { takenAt } = till.result.current.order.payments[1];
    let second!: string;
    await act(async () => { second = await storeSuccessor(order.id); });
    await settle();
    expect((await finished(order.id)).map((row) => row.id).indexOf(second)).toBe(1);
    expect(till.result.current).toMatchObject({ finishedElsewhere: FINISHED_PAID, heldElsewhere: [] });
    const doc = (await db.pos_orders.findOne(second).exec())!;
    await act(async () => { await doc.incrementalModify((data) => { data.payments = [...data.payments, { ...data.payments[0], id: uuidv7(), method: 'cash', amountMinor: 44, takenAt }]; return data; }); });
    await settle();
    expect(till.result.current).toMatchObject({ finishedElsewhere: OPEN, heldElsewhere: ids });
  });

  it('CHG resume: two orders finished the sale and each holds one of the two cash payments: parked and resumed, the copy is cleared', async () => {
    // paidCopy() settles before the second payment, so the two have different times.
    const copy = await paidCopy([partCash]), { order, till, ids } = copy;
    await takenBefore(order.id, async () => { act(() => { ids.push(till.result.current.addTender({ method: 'cash', amountMinor: 30 })!); }); });
    const taken = till.result.current.order.payments.slice(1);
    expect(new Set(taken.map((leg) => leg.takenAt)).size).toBe(2);
    await holdToo(copy, [ids[0]]);
    const first = (await finished(order.id))[0].id;
    let second!: string;
    await act(async () => { second = await storeSuccessor(order.id); });
    const doc = (await db.pos_orders.findOne(second).exec())!;
    await act(async () => { await doc.incrementalModify((data) => { data.payments = [...data.payments, { ...data.payments[0], id: uuidv7(), method: 'cash', amountMinor: 30, takenAt: taken[1].takenAt }]; return data; }); });
    await settle();
    expect(till.result.current).toMatchObject({ finishedElsewhere: OPEN, heldElsewhere: ids });
    const before = await finished(order.id);
    expect(before.map((row) => row.id)).toEqual([first, second]);
    await park(till);
    expect(await draftIds()).toEqual([order.id]);
    await resume(till, order.id, FINISHED);
    expect(await draftIds()).toEqual([]);
    expect(await finished(order.id)).toEqual(before);
    expect(till.result.current.order).toMatchObject({ lineItems: [], payments: [] });
  });

  // CR: the reader is not asked for a payment on a sale this till can see was finished as another order.
  const NOT_ASKED = { legId: null, amountMinor: null, outcome: 'refused', failureReason: null, collect: null, chargedMinor: null };
  const store = (saleId: string) => act(async () => { await storeSuccessor(saleId); });
  const pause = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
  /** The next write of a draft stops until `letIn`. */
  function holdDraft() {
    let letIn!: () => void;
    const held = new Promise<void>((resolve) => { letIn = resolve; }), storage = db.order_drafts.storageInstance, write = storage.bulkWrite.bind(storage);
    vi.spyOn(storage, 'bulkWrite').mockImplementationOnce(async (rows, context) => { await held; return write(rows, context); });
    return { letIn };
  }
  /** The held read or write ends: the reader was not asked, and this is what Send answered. */
  async function notAsked({ letIn }: { letIn: () => void }, { asked, result }: ReturnType<typeof send>) {
    await act(async () => { letIn(); });
    await settle();
    expect(asked).not.toHaveBeenCalled();
    return result;
  }
  /** Send refused outright: no payment written, no draft written, the sentence said. */
  async function expectNotSent(till: Till, amountMinor: number, sentence = OPEN) {
    const before = till.result.current.order, { calls } = vi.spyOn(db.order_drafts.storageInstance, 'bulkWrite').mock, writes = calls.length, { asked, result } = send(till, amountMinor);
    await settle();
    expect(asked).not.toHaveBeenCalled();
    expect(await result).toEqual(NOT_ASKED);
    expect(till.result.current).toMatchObject({ error: sentence, finishedElsewhere: sentence });
    expect(till.result.current.order).toBe(before);
    expect(calls).toHaveLength(writes);
  }

  it('CR row 1 finished before the press: the reader is not asked, nothing is written', async () => {
    await expectNotSent((await paidCopy([])).till, REST);
  });

  it.each([['the write-ahead runs', holdDraft], ['the orders are read', holdRead]])('CR row 2 and row 3 S arrives while %s: the payment failed, the reader is not asked; Try again is refused', async (_name, holdNext) => {
    const { order, till } = await unfinishedCopy(), hold = holdNext(), sent = send(till);
    await settle();
    expect(told(till)).toBeNull();
    await store(order.id);
    expect(await notAsked(hold, sent)).toMatchObject({ legId: expect.any(String), amountMinor: REST, outcome: 'failed', failureReason: 'finished_elsewhere', collect: null });
    expect(till.result.current.order.payments).toMatchObject([{ reopened: true }, { status: 'failed', amountMinor: REST }]);
    expect(told(till)).toBe(OPEN);
    await expectNotSent(till, REST);
  });

  it.each([
    ['row 5 no other order', {}, () => {}],
    ['row 6 the read of the other orders fails', {}, () => { vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone')); }],
  ] as [string, Options, () => void][])('CR %s: the reader takes the payment', async (_name, options, before) => {
    const { till } = await unfinishedCopy(options);
    before();
    const { asked, answer } = send(till);
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await answer('captured')).toMatchObject({ outcome: 'captured' });
    expect(till.result.current).toMatchObject({ error: null, order: { balanceDueMinor: 0, payments: [{ reopened: true }, { status: 'captured' }] } });
  });

  it('CR row 7 the read takes too long: the reader is asked after 1500 ms, and the late answer changes nothing', async () => {
    const { order, till } = await unfinishedCopy(), { letIn } = holdRead(), { asked, answer } = send(till);
    await pause(1200);
    expect(asked).not.toHaveBeenCalled();
    await pause(600);
    expect(asked).toHaveBeenCalledTimes(1);
    await store(order.id);
    const before = till.result.current.order;
    await act(async () => { letIn(); });
    await settle();
    expect(till.result.current.order).toBe(before);
    expect(await answer('captured')).toMatchObject({ outcome: 'captured' });
    expect(told(till)).toBe(FINISHED_READER);
  });

  it('CR row 8 an ordinary sale: the reader is asked, the orders are not read', async () => {
    const till = await ordinarySale('cash', []), query = vi.spyOn(db.pos_orders.storageInstance, 'query'), { asked, answer } = send(till, 360);
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await answer('captured')).toMatchObject({ outcome: 'captured' });
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ['voided while the write-ahead runs', 'voided', holdDraft, 0], ['voided while the orders are read', 'voided', holdRead, 0],
    ['removed while the orders are read', 'removed', holdRead, 0], ['voided during a read that takes too long', 'voided', holdRead, 1600],
  ] as const)('CR row 9 the payment is %s: the reader is not asked', async (_name, how, holdNext, late) => {
    const { till } = await unfinishedCopy(), hold = holdNext(), sent = send(till, REST, how === 'removed' ? 'manual' : 'server');
    await settle();
    const { id } = till.result.current.order.payments[1];
    act(() => { if (how === 'removed') till.result.current.removeTender(id); else expect(till.result.current.voidTender(id)).toBe(true); });
    const after = till.result.current.order;
    expect(after.payments).toMatchObject([{ reopened: true }, ...(how === 'removed' ? [] : [{ id, status: 'voided' }])]);
    if (late) { await pause(late); expect(sent.asked).not.toHaveBeenCalled(); expect(await sent.result).toMatchObject({ outcome: 'failed' }); }
    expect(await notAsked(hold, sent)).toMatchObject({ legId: id, outcome: 'failed', failureReason: 'cancelled', collect: null });
    expect(till.result.current.order).toBe(after);
    expect(till.result.current.error).toBeNull();
  });

  it.each([['', 0], [', and the read takes too long', 1600]])('CR row 10 the copy is cleared and another sale rung up meanwhile%s: the reader is not asked, the new sale is untouched', async (_name, late) => {
    const { order, till } = await unfinishedCopy(), hold = holdRead(), sent = send(till);
    await settle();
    act(() => { expect(till.result.current.voidTender(till.result.current.order.payments[1].id)).toBe(true); });
    await store(order.id);
    await complete(till);
    expect(till.result.current.error).toBe(FINISHED);
    act(() => { expect(till.result.current.addCustomLine({ name: 'Mug', priceMinor: 300 })).toHaveProperty('id'); });
    const { order: next, error } = till.result.current;
    expect(next).toMatchObject({ payments: [], lineItems: [{ name: 'Mug' }] });
    if (late) await pause(late);
    expect(await notAsked(hold, sent)).toMatchObject({ outcome: 'failed', failureReason: 'cancelled' });
    expect(till.result.current).toMatchObject({ order: next, error });
  });

  it.each(['cash', 'external'] as const)('CR row 11 a %s payment recorded by hand on a finished sale: refused', async (method) => {
    const { till } = await paidCopy([]);
    act(() => { expect(till.result.current.addTender({ method, amountMinor: REST })).toBeNull(); });
    await settle();
    expect(till.result.current).toMatchObject({ error: SALE_FINISHED_ELSEWHERE_NOT_TAKEN, finishedElsewhere: OPEN, order: { balanceDueMinor: REST, payments: [{ reopened: true }] } });
    expect(till.result.current.order.payments).toHaveLength(1);
  });

  it('CR row 12 no orders option: the reader is asked, the orders are not read', async () => {
    const { order, till } = await unfinishedCopy({ orders: undefined }), query = vi.spyOn(db.pos_orders.storageInstance, 'query');
    await store(order.id);
    const { asked, answer } = send(till);
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await answer('captured')).toMatchObject({ outcome: 'captured' });
    expect(query).not.toHaveBeenCalled();
  });

  it('CR row 13 S holds the payment taken here too: Send for the rest is refused the same way', async () => {
    const copy = await paidCopy([partCash]);
    await holdToo(copy, copy.ids);
    expect(copy.till.result.current.heldElsewhere).toEqual(copy.ids);
    await expectNotSent(copy.till, copy.till.result.current.order.balanceDueMinor);
  });

  // CCL: a Cancel pressed before the reader is asked, and a sentence the till already shows, both stop the reader.
  /** The next read of the stored orders stops until `letIn`, then fails. */
  function holdFailingRead() {
    let letIn!: () => void;
    const held = new Promise<void>((resolve) => { letIn = resolve; });
    const asked = vi.spyOn(db.pos_orders.storageInstance, 'query').mockImplementationOnce(async () => { await held; throw new Error('disk gone'); });
    return { letIn, asked };
  }
  /** Send on a reopened copy, held by `holdNext`. `press` is the cashier's Cancel. */
  async function heldSend(holdNext: () => { letIn: () => void }) {
    const copy = await unfinishedCopy(), hold = holdNext(), press = vi.fn(() => false), sent = send(copy.till, REST, 'server', press);
    await settle();
    return { ...copy, hold, sent, press: () => { press.mockReturnValue(true); } };
  }
  const payment = (till: Till, status: string) => expect(till.result.current.order.payments).toMatchObject([{ reopened: true }, { status, amountMinor: REST }]);

  it.each([
    ['row 2 while the draft is saved', holdDraft, 0], ['row 3 and row 11 while the orders are read', holdRead, 0],
    ['row 4 while the orders are read, and the read fails', holdFailingRead, 0], ['row 4 while the orders are read, and the read takes too long', holdRead, 1600],
  ] as const)('CCL %s: Cancel voids the payment, the reader is not asked, and the sale parks', async (_name, holdNext, late) => {
    const { order, till, hold, sent, press } = await heldSend(holdNext), reads = holdNext === holdDraft ? vi.spyOn(db.pos_orders.storageInstance, 'query') : null;
    press();
    if (late) { await pause(late); expect(await sent.result).toMatchObject({ outcome: 'voided' }); }
    expect(await notAsked(hold, sent)).toMatchObject({ legId: expect.any(String), amountMinor: REST, outcome: 'voided', failureReason: 'cancelled', collect: null });
    if (reads) expect(reads).not.toHaveBeenCalled();
    payment(till, 'voided');
    expect(till.result.current.error).toBeNull();
    await park(till);
    expect(await draftIds()).toEqual([order.id]);
  });

  it('CCL row 5 Cancel while the orders are read, and S arrives too: voided, not failed, and the sentence stays', async () => {
    const { order, till, hold, sent, press } = await heldSend(holdRead);
    press();
    await store(order.id);
    expect(await notAsked(hold, sent)).toMatchObject({ outcome: 'voided', failureReason: 'cancelled' });
    payment(till, 'voided');
    expect(till.result.current).toMatchObject({ error: null, finishedElsewhere: OPEN });
  });

  it.each([['row 20 fails', holdFailingRead, 0], ['row 21 takes too long', holdRead, 1600]] as const)('CCL %s: S arrives while the orders are read, and the sentence on screen stops the reader', async (_name, holdNext, late) => {
    const { order, till, hold, sent } = await heldSend(holdNext);
    await store(order.id);
    await settle();
    expect(told(till)).toBe(VOID_IT);
    if (late) { await pause(late); expect(await sent.result).toMatchObject({ outcome: 'failed' }); }
    expect(await notAsked(hold, sent)).toMatchObject({ outcome: 'failed', failureReason: 'finished_elsewhere', collect: null });
    payment(till, 'failed');
    expect(told(till)).toBe(OPEN);
  });

  it('CCL row 22 the live query failed, so nothing is told, and the read finds S: the reader is not asked', async () => {
    const { order, till } = await unfinishedCopy(), broken = vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValue(new Error('disk gone'));
    await store(order.id);
    await settle();
    expect(broken).toHaveBeenCalled();
    broken.mockRestore();
    const sent = send(till);
    await settle();
    expect(told(till)).toBeNull();
    expect(await notAsked({ letIn: () => {} }, sent)).toMatchObject({ outcome: 'failed', failureReason: 'finished_elsewhere' });
    payment(till, 'failed');
  });

  it('CCL row 23 the payment is voided while a failing read runs: the reader is not asked, nothing is written again', async () => {
    const { till, hold, sent } = await heldSend(holdFailingRead);
    act(() => { expect(till.result.current.voidTender(till.result.current.order.payments[1].id)).toBe(true); });
    const after = till.result.current.order;
    expect(await notAsked(hold, sent)).toMatchObject({ outcome: 'failed', failureReason: 'cancelled' });
    expect(till.result.current.order).toBe(after);
  });

  it('CCL row 24 Send refused because S is there, then park and resume: parked, and the copy is cleared', async () => {
    const { order, till } = await paidCopy([]);
    await expectNotSent(till, REST);
    await park(till);
    await resume(till, order.id, FINISHED);
    expect(await draftIds()).toEqual([]);
    expect(till.result.current.order).toMatchObject({ lineItems: [], payments: [] });
  });

  it('CCL row 26 cash that S does not hold is on the copy: Send is refused with the give-it-back sentence', async () => {
    const { till } = await paidCopy([partCash]);
    await expectNotSent(till, till.result.current.order.balanceDueMinor, FINISHED_PAID);
  });

  // #3442: a sale this till can see was finished as another order takes no cash and no payment recorded by hand.
  describe('FER', () => {
    const NOT_TAKEN = 'This payment was not taken: this sale was already finished as another order. Hand back any cash, and reverse a card charged on a separate terminal on that terminal.';
    const external = (amountMinor: number, more: Partial<Tender> = {}): Tender => ({ method: 'external', amountMinor, ...more });
    const cashRounding = { capabilities: { ...capabilities, cashRounding: true } }, rounding = { incrementMinor: 10, mode: 'nearest' } as const;
    const pay = (till: Till, tender: Tender, on: Sale = till.result.current) => { let id!: string | null; act(() => { id = on.addTender(tender); }); return id; };
    const start = (till: Till, method: 'cash' | 'external') => act(async () => { await till.result.current.startTender(method); });
    const own = (till: Till) => till.result.current.order.payments.filter((leg) => leg.reopened !== true);
    /** The payment is refused with the new sentence, and the sale, the stage, the drafts and the orders are as they were. */
    async function expectNotTaken(copy: Copy, tender: Tender, on?: Sale) {
      const { error: _, ...before } = await everything(copy), live = told(copy.till);
      expect(live).not.toBeNull();
      expect(pay(copy.till, tender, on)).toBeNull();
      await settle();
      expect(await everything(copy)).toEqual({ ...before, error: NOT_TAKEN });
      expect(told(copy.till)).toBe(live);
    }
    /** The payment is recorded, and nothing is said. */
    function expectTaken(till: Till, tender: Tender) {
      const count = till.result.current.order.payments.length, id = pay(till, tender);
      expect(id).toEqual(expect.any(String));
      expect(till.result.current.error).toBeNull();
      expect(till.result.current.order.payments).toHaveLength(count + 1);
      expect(till.result.current.order.payments.at(-1)).toMatchObject({ id, ...tender });
      return id!;
    }

    it('the sentence', () => { expect(SALE_FINISHED_ELSEWHERE_NOT_TAKEN).toBe(NOT_TAKEN); });

    it.each([
      ['T1 cash for the rest', newCash], ['T2 a card recorded by hand for the rest', external(REST)],
      ['T3 a card recorded by hand with its method and reference, for a part', external(50, { methodId: 'terminal', reference: 'A-1' })], ['T4 cash for a part', partCash],
    ])('FER %s: refused, nothing changes', async (_name, tender) => {
      const copy = await paidCopy([]);
      expect(told(copy.till)).toBe(OPEN);
      await expectNotTaken(copy, tender);
    });

    // 1.44 rounds to 1.40; 0.04 rounds to nothing, so it would be written off.
    it.each([['settles at the rounded amount', 120, REST, 140], ['writes the rest off', 3, 4, 0]])('FER T5 cash that %s: refused, no rounding entry', async (_name, off, due, amountMinor) => {
      const copy = await paidCopy([], { off, options: cashRounding });
      expect(copy.till.result.current.order.balanceDueMinor).toBe(due);
      await expectNotTaken(copy, { method: 'cash', amountMinor, rounding });
      expect(copy.till.result.current.order.cashRoundings ?? []).toEqual([]);
    });

    it('FER T6 cash for picked items: refused', async () => {
      const copy = await paidCopy([]);
      await expectNotTaken(copy, { method: 'cash', amountMinor: 100, tenderedMinor: 200, units: { [copy.till.result.current.order.lineItems[0].id]: 1 } });
    });

    it('FER T7 cash was taken here before the other order arrived: no more is taken, and that cash can be given back', async () => {
      const copy = await paidCopy([partCash]), { till, ids } = copy;
      expect(told(till)).toBe(FINISHED_PAID);
      await expectNotTaken(copy, { method: 'cash', amountMinor: 50 });
      await expectNotTaken(copy, external(50));
      act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
      expect(own(till)).toMatchObject([{ id: ids[0], status: 'voided' }]);
      expect(told(till)).toBe(OPEN);
    });

    it.each([['T8', 'captured', FINISHED_READER], ['T9', 'pending', VOID_IT]] as const)('FER %s a %s reader payment is on the copy: cash is refused, the reader payment stays', async (_row, status, sentence) => {
      const copy = await paidCopy([reader(status, 44)]);
      expect(told(copy.till)).toBe(sentence);
      await expectNotTaken(copy, { method: 'cash', amountMinor: 50 });
      expect(own(copy.till)).toMatchObject([{ id: copy.ids[0], status }]);
    });

    /** The copy in the tender stage with a card filled in before S arrived. */
    async function filledIn() {
      const copy = await copyInCart({ copy: { withoutCoupons: true } });
      await takenBefore(copy.order.id, () => start(copy.till, 'external'));
      expect(own(copy.till)).toMatchObject([{ method: 'external', amountMinor: REST }]);
      expect(told(copy.till)).not.toBeNull();
      return copy;
    }

    it.each(['cash', 'external'] as const)('FER T10 setTender %s: refused, and a payment filled in before stays', async (method) => {
      for (const copy of [await paidCopy([]), await filledIn()]) {
        const { error: _, ...before } = await everything(copy);
        act(() => { copy.till.result.current.setTender({ method, amountMinor: 50 }); });
        await settle();
        expect(await everything(copy)).toEqual({ ...before, error: NOT_TAKEN });
        copy.till.unmount();
      }
    });

    it('FER T11 setTender(null) clears the card filled in before the other order arrived', async () => {
      const { till } = await filledIn();
      act(() => { till.result.current.setTender(null); });
      expect(own(till)).toEqual([]);
      expect(till.result.current).toMatchObject({ error: null, finishedElsewhere: OPEN, stage: { kind: 'tender' }, order: { balanceDueMinor: REST } });
    });

    it.each([['T12', 'cash'], ['T13', 'external']] as const)('FER %s checkout opens for %s, and nothing is filled in', async (_row, method) => {
      const { till } = await copyInCart({ copy: { withoutCoupons: true } });
      await settle();
      expect(till.result.current).toMatchObject({ finishedElsewhere: OPEN, stage: { kind: 'cart' } });
      await start(till, method);
      expect(own(till)).toEqual([]);
      expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'tender' }, order: { balanceDueMinor: REST } });
    });

    it('FER T14 cash is held and checkout opens for a card: the cash stays, nothing is filled in, and it can be given back', async () => {
      const { till, ids } = await paidCopy([partCash]);
      act(() => { till.result.current.cancelTender(); });
      expect(till.result.current).toMatchObject({ finishedElsewhere: FINISHED_PAID, stage: { kind: 'cart' } });
      await start(till, 'external');
      expect(own(till)).toHaveLength(1);
      expect(own(till)).toMatchObject([{ id: ids[0], ...partCash }]);
      expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'tender' } });
      act(() => { expect(till.result.current.voidTender(ids[0])).toBe(true); });
      expect(own(till)).toMatchObject([{ id: ids[0], status: 'voided' }]);
    });

    it('FER T24 a parked sale of this till, its own cash given back so that nothing is held: checkout opens for a card, nothing is filled in and no refusal shows', async () => {
      const till = await ordinarySale('cash', [partCash]), { id } = till.result.current.order;
      await park(till);
      await store(id);
      await resume(till, id);
      await settle();
      expect(told(till)).toBe(FINISHED_PAID);
      act(() => { expect(till.result.current.voidTender(own(till)[0].id)).toBe(true); });
      act(() => { till.result.current.cancelTender(); });
      await settle();
      expect(till.result.current).toMatchObject({ error: null, finishedElsewhere: OPEN, stage: { kind: 'cart' } });
      await start(till, 'external');
      expect(till.result.current.order.payments).toMatchObject([{ ...partCash, status: 'voided' }]);
      expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'tender' } });
    });

    it('FER T17 a payment entered before a restart waits for its answer: its own sentence, nothing changes', async () => {
      const copy = await twoPreFilled('external'), { order, till } = copy;
      await act(async () => { expect(await till.result.current.park()).toBeNull(); });
      await resume(till, order.id);
      await settle();
      expect(told(till)).toBe(OPEN);
      act(() => { till.result.current.setTender(null); });
      const { error: _, ...before } = await everything({ ...copy, till });
      expect(pay(till, newCash)).toBeNull();
      await settle();
      expect(await everything({ ...copy, till })).toEqual({ ...before, error: enteredRest });
      expect(till.result.current.enteredPayment).toMatchObject({ sentence: enteredRest });
    });

    it.each([['cash', newCash], ['a card recorded by hand', external(REST)]])('FER T18 no orders option, so nothing is told: %s is taken', async (_name, tender) => {
      const { order, till } = await unfinishedCopy({ orders: undefined });
      await store(order.id);
      await settle();
      expect(told(till)).toBeNull();
      expectTaken(till, tender);
    });

    it.each([
      ['T19 a reopened sale with no other order', REST, async () => (await unfinishedCopy()).till], ['T20 an ordinary sale', 360, () => ordinarySale('cash', [])],
    ] as [string, number, () => Promise<Till>][])('FER %s: cash, a card by hand, setTender and a card filled in at checkout, all as before', async (_name, due, make) => {
      const till = await make();
      expectTaken(till, partCash);
      const second = expectTaken(till, external(50));
      act(() => { expect(till.result.current.voidTender(second)).toBe(true); });
      act(() => { till.result.current.setTender({ method: 'cash', amountMinor: due }); });
      expect(till.result.current.error).toBeNull();
      // setTender replaces only the payment filled in at checkout: the ones added stay.
      const added = [partCash, { id: second, ...external(50), status: 'voided' }];
      expect(own(till)).toHaveLength(3);
      expect(own(till)).toMatchObject([...added, { method: 'cash', amountMinor: due }]);
      act(() => { till.result.current.cancelTender(); });
      act(() => { till.result.current.setTender(null); });
      expect(own(till)).toHaveLength(2);
      expect(own(till)).toMatchObject(added);
      await start(till, 'external');
      expect(own(till)).toHaveLength(3);
      expect(own(till)).toMatchObject([...added, { method: 'external', amountMinor: due - partCash.amountMinor }]);
      expect(till.result.current).toMatchObject({ error: null, stage: { kind: 'tender' } });
    });

    it('FER T21 the other order arrives between two payments: the first is recorded, the second refused, on a sale object kept from before too', async () => {
      const copy = await unfinishedCopy(), { order, till } = copy;
      const first = expectTaken(till, partCash), kept = till.result.current;
      expect(kept.finishedElsewhere).toBeNull();
      await store(order.id);
      await settle();
      expect(told(till)).toBe(FINISHED_PAID);
      await expectNotTaken(copy, { method: 'cash', amountMinor: 50 }, kept);
      await expectNotTaken(copy, external(50), kept);
      await expectNotTaken(copy, { method: 'cash', amountMinor: 50 });
      expect(own(till)).toMatchObject([{ id: first, ...partCash }]);
    });

    it('FER T22 the other order is removed again: the payment is taken', async () => {
      const copy = await paidCopy([]), { order, till } = copy;
      await expectNotTaken(copy, newCash);
      await act(async () => { await db.pos_orders.findOne((await finished(order.id))[0].id).remove(); });
      await settle();
      expect(told(till)).toBeNull();
      expectTaken(till, newCash);
    });

    it('FER T22 parked and resumed, which clears it: the next sale takes its payment', async () => {
      const copy = await paidCopy([]), { order, till } = copy;
      await expectNotTaken(copy, newCash);
      await park(till);
      await resume(till, order.id, FINISHED);
      await sellNext(till);
    });

    it.each(['cash', 'external'] as const)('FER F7 setTender %s on a sale object kept from before the other order arrived: refused, nothing changes', async (method) => {
      const copy = await unfinishedCopy(), { order, till } = copy, kept = till.result.current;
      expect(kept.finishedElsewhere).toBeNull();
      await store(order.id);
      await settle();
      expect(told(till)).toBe(OPEN);
      const { error: _, ...before } = await everything(copy);
      act(() => { kept.setTender({ method, amountMinor: 50 }); });
      await settle();
      expect(await everything(copy)).toEqual({ ...before, error: NOT_TAKEN });
      expect(own(till)).toEqual([]);
    });

    it('FER T23 on the receipt: the sale is finished', async () => {
      const till = await ordinarySale('cash', [{ method: 'cash', amountMinor: 360 }]);
      await complete(till);
      expect(till.result.current.stage.kind).toBe('receipt');
      expect(pay(till, partCash)).toBeNull();
      expect(till.result.current.error).toBe(SALE_FINISHED);
    });

    it('FER T23 while the sale is saved: the saving sentence, also in the same press as Complete', async () => {
      const kept = await unfinishedCopy({ onSaleCompleted: vi.fn().mockRejectedValueOnce(new Error('Storage full')) });
      expectTaken(kept.till, newCash);
      await complete(kept.till);
      await store(kept.order.id);
      await settle();
      expect(kept.till.result.current.saving).toBe(true);
      expect(pay(kept.till, partCash)).toBeNull();
      expect(kept.till.result.current.error).toBe(SALE_SAVING);
      kept.till.unmount();

      const { till } = await paidCopy([]);
      expect(told(till)).toBe(OPEN);
      const { letIn } = holdRead();
      let id: string | null | undefined;
      act(() => { void till.result.current.complete(); id = till.result.current.addTender(newCash); });
      expect(id).toBeNull();
      expect(till.result.current.error).toBe(SALE_SAVING);
      expect(own(till)).toEqual([]);
      await act(async () => { letIn(); });
      await settle();
    });
  });
});
