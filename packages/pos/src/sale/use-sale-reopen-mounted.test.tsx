import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, useParkedSales, writeOrderDraft, type Order } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { liveRecord } from '../order/order-drafts';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { uuidv7 } from '../pos-order/uuidv7';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { createTaxContext, TaxProvider } from '../tax';
import { useSale } from './use-sale';

// A reopened sale that is resumed in the cart has no parked draft: reopening it again would write a second copy of a paid sale.
const currency = 'GBP', capabilities = { orderCreate: 12 };
const taxProps = { pricesIncludeTax: false, ratesPpm: { default: 200000 } };
const taxContext = createTaxContext(taxProps);
type Options = Partial<NonNullable<Parameters<typeof useSale>[1]>>;
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;

beforeEach(async () => {
  db = await createRxDatabase({ name: `reopenmounted${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator() });
});
afterEach(async () => { cleanup(); await db.remove(); });

/** A coupon sale paid in full in cash, refused by the store. */
async function refused(): Promise<PosOrder> {
  const builder = createOrderBuilder({ currency, taxContext });
  const lineId = builder.addLine({ productId: 'p1', name: 'Shirt', unitPrice: { amount: 1000, currency }, quantity: 2 });
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 120 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities, now: new Date('2026-11-21T10:00:00.000Z') }),
    syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' } };
  await db.pos_orders.insert(order);
  return order;
}
type Deps = Parameters<typeof reopenRefusedOrder>[1];
const reopen = (id: string, options?: { withoutCoupons: true }, overrides: Partial<Deps> = {}) => reopenRefusedOrder(id, {
  orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, taxContext, capabilities, ...overrides }, options);
const drafts = async (): Promise<Array<{ id: string; data: string }>> =>
  (await db.order_drafts.find().exec()).map((row) => ({ id: row.id, data: row.data }));
const storedOrders = async () => (await db.pos_orders.find().exec()).map((row) => row.toJSON(true));
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

function mount(options: Options = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => <TaxProvider {...taxProps}>{children}</TaxProvider>;
  return renderHook(() => useSale({ currency }, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities,
    drafts: db.order_drafts, onSaleCompleted: async (order) => { await db.pos_orders.insert(order); }, ...options }), { wrapper });
}
type Till = ReturnType<typeof mount>;
async function resume(till: Till, id: string) {
  await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
  expect(till.result.current.order.id).toBe(id);
}
/** G1's cart: a refused sale reopened, then resumed, so its cart holds only reopened payments and there is no draft. */
async function reopenedInCart(options: Options = {}, reopenOptions?: { withoutCoupons: true }) {
  const order = await refused();
  await reopen(order.id, reopenOptions);
  const till = mount(options);
  await resume(till, order.id);
  await settle();
  expect(till.result.current.order.payments.map((payment) => payment.reopened)).toEqual([true]);
  expect(await drafts()).toEqual([]);
  return { order, till };
}
async function expectRefusedUnchanged(attempt: () => Promise<string>, reason = 'open_in_cart') {
  const before = { drafts: await drafts(), orders: await storedOrders() };
  await expect(attempt()).rejects.toMatchObject({ name: 'ReopenRefusedOrderError', reason });
  await settle();
  expect({ drafts: await drafts(), orders: await storedOrders() }).toEqual(before);
}
async function expectFreshDraft(order: PosOrder) {
  expect(await drafts()).toEqual([]);
  expect(await reopen(order.id)).toBe(order.id);
  const [draft, ...rest] = await drafts();
  expect([draft.id, rest]).toEqual([order.id, []]);
  const saved: Order = JSON.parse(draft.data);
  expect(saved.totalMinor).toBe(order.totalMinor);
  expect(saved.payments).toMatchObject([{ method: 'cash', amountMinor: order.totalMinor, reopened: true }]);
}
/** Discards the parked copy as the parked list does. */
async function discard(id: string) {
  const { result, unmount } = renderHook(() => useParkedSales(db.order_drafts));
  await act(async () => { await result.current.discard(id); });
  unmount();
}

describe('reopenRefusedOrder while a mounted useSale holds the sale', () => {
  it('G1 only reopened payments in the cart: refused, no draft, the stored order and the cart as they were', async () => {
    const { order, till } = await reopenedInCart();
    const cart = till.result.current.order;
    await expectRefusedUnchanged(() => reopen(order.id));
    expect(await drafts()).toEqual([]);
    expect(till.result.current.order).toEqual(cart);
  });

  it('G2 the same with withoutCoupons: refused, nothing written', async () => {
    const { order } = await reopenedInCart();
    await expectRefusedUnchanged(() => reopen(order.id, { withoutCoupons: true }));
  });

  it('G3 on the tender screen: refused', async () => {
    const { order, till } = await reopenedInCart({}, { withoutCoupons: true });
    await act(async () => { await till.result.current.startTender('cash'); });
    expect(till.result.current.stage).toEqual({ kind: 'tender', method: 'cash' });
    await expectRefusedUnchanged(() => reopen(order.id));
  });

  it('G4 a new payment taken, so autosave wrote a live draft: refused, and that draft is as it was', async () => {
    const { order, till } = await reopenedInCart({ orders: db.pos_orders, session: { id: 's1', sessions: db.register_sessions } }, { withoutCoupons: true });
    await act(async () => { await till.result.current.startTender('cash'); });
    act(() => { expect(till.result.current.addTender({ method: 'cash', amountMinor: 50 })).toEqual(expect.any(String)); });
    await settle();
    const [live, ...rest] = await drafts();
    expect([live.id, rest]).toEqual([order.id, []]);
    expect(liveRecord(live.data)).toMatchObject({ sessionId: 's1' });
    await expectRefusedUnchanged(() => reopen(order.id));
    expect(await drafts()).toEqual([live]);
  });

  it('G5 parked again: resolves to its id, the parked draft as it was', async () => {
    const { order, till } = await reopenedInCart();
    await act(async () => { expect(await till.result.current.park()).toBeNull(); });
    const parked = await drafts();
    expect(parked.map(({ id }) => id)).toEqual([order.id]);
    expect(await reopen(order.id)).toBe(order.id);
    expect(await drafts()).toEqual(parked);
  });

  it('G6 parked, then the parked copy discarded: a fresh draft', async () => {
    const { order, till } = await reopenedInCart();
    await act(async () => { expect(await till.result.current.park()).toBeNull(); });
    await discard(order.id);
    await expectFreshDraft(order);
  });

  it('G7 the cart now holds another sale and the draft is gone: a fresh draft', async () => {
    const { order, till } = await reopenedInCart();
    await act(async () => { expect(await till.result.current.park()).toBeNull(); });
    act(() => { till.result.current.newSale(); });
    act(() => { expect(till.result.current.addCustomLine({ name: 'Bag', priceMinor: 300 })).toHaveProperty('id'); });
    await discard(order.id);
    expect(till.result.current.order.id).not.toBe(order.id);
    await expectFreshDraft(order);
  });

  it('G8 the sale screen unmounted while it held the sale: a fresh draft', async () => {
    const { order, till } = await reopenedInCart();
    till.unmount();
    await expectFreshDraft(order);
  });

  it('G9 two mounted hooks hold it: refused until both unmount', async () => {
    const { order, till } = await reopenedInCart();
    await writeOrderDraft(db.order_drafts, till.result.current.order);
    const second = mount();
    await resume(second, order.id);
    await expectRefusedUnchanged(() => reopen(order.id));
    till.unmount();
    await expectRefusedUnchanged(() => reopen(order.id));
    second.unmount();
    await expectFreshDraft(order);
  });

  it('G10 another sale in the cart: reopened', async () => {
    const order = await refused();
    const till = mount();
    act(() => { expect(till.result.current.addCustomLine({ name: 'Bag', priceMinor: 300 })).toHaveProperty('id'); });
    await expectFreshDraft(order);
  });

  it('G11 completed, its receipt still showing: already_replaced, not open_in_cart', async () => {
    const { order, till } = await reopenedInCart();
    await act(async () => { await till.result.current.complete(); });
    expect(till.result.current.stage.kind).toBe('receipt');
    expect(till.result.current.order.id).toBe(order.id);
    await expectRefusedUnchanged(() => reopen(order.id), 'already_replaced');
  });

  // Both write sites: the carried coupons, and the drop. The cashier resumes the parked copy during the function's draft read.
  it.each([['carried coupons', undefined], ['withoutCoupons', { withoutCoupons: true as const }]])(
    'G12 resumed while reopenRefusedOrder reads (%s): refused, nothing written', async (_name, options) => {
      const order = await refused();
      await reopen(order.id);
      // No stamp on the stored order, so one written by the refused attempt would show.
      await (await db.pos_orders.findOne(order.id).exec())!.incrementalModify((data) => { delete data.reopenedAt; return data; });
      const till = mount();
      let resumed = 0;
      const racing = new Proxy(db.order_drafts, { get: (target, key) => key !== 'findOne' ? Reflect.get(target, key) : (id: string) => ({
        exec: async () => {
          resumed += 1;
          await resume(till, id);
          return target.findOne(id).exec();
        },
      }) });
      const before = await storedOrders();
      expect(before[0].reopenedAt).toBeUndefined();
      await expect(reopen(order.id, options, { drafts: racing })).rejects.toMatchObject({ reason: 'open_in_cart' });
      expect(resumed).toBe(1);
      expect(await drafts()).toEqual([]);
      expect(await storedOrders()).toEqual(before);
    });

  it('G13 a second reopen tried, then every copy the till holds completed: one finished order, no draft', async () => {
    const { order, till } = await reopenedInCart();
    const second = await reopen(order.id).catch((error: unknown) => error);
    // What the cashier can do with a second copy: resume it on another sale screen and finish it too.
    const copies = (await drafts()).map(({ id }) => id);
    const others: Till[] = [];
    for (const id of copies) {
      const other = mount();
      await resume(other, id);
      others.push(other);
    }
    for (const { result } of [till, ...others]) {
      await act(async () => { await result.current.complete(); });
      expect(result.current.error).toBeNull();
    }
    const finished = (await storedOrders()).filter(({ saleId, id }) => saleId === order.id && id !== order.id);
    expect(finished).toHaveLength(1);
    expect(await drafts()).toEqual([]);
    expect(second).toMatchObject({ reason: 'open_in_cart' });
  });

  it.each([
    ['not_found', async (row: { remove(): Promise<unknown> }) => { await row.remove(); }],
    ['not_rejected', async (row: { incrementalPatch(patch: Partial<PosOrder>): Promise<unknown> }) => { await row.incrementalPatch({ syncStatus: 'pending' }); }],
    ['code_not_reopenable', async (row: { incrementalPatch(patch: Partial<PosOrder>): Promise<unknown> }) => { await row.incrementalPatch({ error: { code: 'insufficient_stock', message: 'x' } }); }],
  ])('G14 %s wins while the sale is in the cart', async (reason, change) => {
    const { order } = await reopenedInCart();
    await change((await db.pos_orders.findOne(order.id).exec())!);
    await expectRefusedUnchanged(() => reopen(order.id), reason);
  });

  // Each builds a state where both reasons apply: refused as the first while the sale is in the cart, as the second once it is not.
  const patchOrder = async (id: string, patch: Partial<PosOrder>) => { await (await db.pos_orders.findOne(id).exec())!.incrementalPatch(patch); };
  it.each<[string, (order: PosOrder, till: Till) => Promise<unknown>, { withoutCoupons: true }?]>([
    ['session_closed', async (order) => {
      await db.register_sessions.insert({ id: 's1', register_id: 'register-1', status: 'closed', opened_at_gmt: '2026-12-23T08:00:00Z', counted_float_minor: 0 });
      await patchOrder(order.id, { sessionId: 's1' });
    }],
    ['session_closed', (order) => patchOrder(order.id, { countedInClosureOf: 's1' })],
    ['discarded_draft', async (order, till) => {
      await writeOrderDraft(db.order_drafts, till.result.current.order);
      const row = (await db.order_drafts.findOne(order.id).exec())!;
      await row.incrementalPatch({ data: JSON.stringify({ ...JSON.parse(row.data), discarded: { at: '2026-12-23T09:00:00Z', sessionId: 's1', approvedBy: 'manager' } }) });
    }],
    ['carried_draft_exists', (_order, till) => writeOrderDraft(db.order_drafts, till.result.current.order), { withoutCoupons: true }],
  ])('G15 open_in_cart comes before %s', async (second, arrange, options) => {
    const { order, till } = await reopenedInCart();
    await arrange(order, till);
    await expectRefusedUnchanged(() => reopen(order.id, options), 'open_in_cart');
    till.unmount();
    await expectRefusedUnchanged(() => reopen(order.id, options), second);
  });

  it('G16 already_replaced comes before open_in_cart', async () => {
    const { order, till } = await reopenedInCart();
    await expectRefusedUnchanged(() => reopen(order.id), 'open_in_cart');
    await db.pos_orders.insert({ ...order, id: uuidv7(), saleId: order.id, commandId: uuidv7() });
    expect(till.result.current).toMatchObject({ order: { id: order.id }, stage: { kind: 'cart' } });
    await expectRefusedUnchanged(() => reopen(order.id), 'already_replaced');
  });
});
