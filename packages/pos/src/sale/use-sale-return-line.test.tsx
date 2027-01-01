import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { paymentMethodOf } from '@tallyui/core';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { createTaxContext, TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import type { SaleCoupon } from './woocommerce/coupons';
import { createDiscountCodes } from './woocommerce/discount-codes';
import { COUPON_CARRY_STALE, COUPON_WITH_RETURN, INVALID_QUANTITY, PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, PAYMENT_IN_MOTION, RETURN_LINES_UNAVAILABLE, RETURN_WITH_COUPON, SALE_BELOW_ZERO, SALE_PARTLY_PAID, SALE_SETTLE_ONLY, TENDER_GATE_NOT_ASKED, useSale } from './use-sale';

type Settings = Parameters<typeof useSale>[0];
type SaleOptions = Parameters<typeof useSale>[1];
const [shirt, mug] = catalogueEntries([{ id: 10, name: 'Shirt', price: '12.00' }, { id: 20, name: 'Mug', price: '5.00' }], traits, { currency: 'EUR' });
const tax = { pricesIncludeTax: false, ratesPpm: { default: 0 }, rounding: { granularity: 'woocommerce' as const, roundAtSubtotal: false }, taxRates: { standard: [] } };
const on = { orderCreate: 14, returnLines: true, coupons: true } as SaleOptions['capabilities'];
const off = { orderCreate: 14, coupons: true } as SaleOptions['capabilities'];
const ten: SaleCoupon = { id: 101, code: 'ten', discount_type: 'percent', amount: '10' };

let db: RxDatabase;
beforeEach(async () => {
  db = await createRxDatabase({ name: `returnsale${Math.random().toString(36).slice(2)}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
});
afterEach(async () => { cleanup(); await db.remove(); });

function till(overrides: Partial<SaleOptions> = {}, settings: Partial<Settings> = {}) {
  const onSaleCompleted = vi.fn(async (_order: PosOrder) => {});
  const options: SaleOptions = { registerId: 'r', cashierRef: '7', capabilities: on, returnLines: true, drafts: db.pos_drafts, autosave: false, onSaleCompleted, ...overrides };
  const { result, rerender } = renderHook((opts: SaleOptions) => useSale({ currency: 'EUR', ...settings }, opts), {
    initialProps: options, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...tax}>{children}</TaxProvider> });
  const t = {
    sale: () => result.current, onSaleCompleted,
    use: (capabilities: SaleOptions['capabilities']) => rerender({ ...options, capabilities }),
    quantities: () => result.current.order.lineItems.map((line) => line.quantity),
    /** Adds the product as its own line and gives the line's id. */
    add(entry = shirt) { act(() => { result.current.add(entry, traits); }); return result.current.order.lineItems.at(-1)!.id; },
    set(id: string, quantity: number) {
      let refusal: string | null = null;
      act(() => { refusal = result.current.setQuantity(id, quantity); });
      return refusal;
    },
    /** `sold` shirts and one mug back: 5.00 comes off. */
    exchange(sold = 1) { const id = t.add(); if (sold !== 1) t.set(id, sold); const back = t.add(mug); expect(t.set(back, -1)).toBeNull(); return { id, back }; },
    /** One mug sold, one shirt back: 7.00 below zero. */
    belowZero() { t.add(mug); const back = t.add(); expect(t.set(back, -1)).toBeNull(); expect(result.current.order.totalMinor).toBe(-700); return back; },
    /** Opens the payment and adds a cash one; gives its id, or null. */
    pay(amountMinor: number, units?: Record<string, number>) {
      let id: string | null = null;
      act(() => { result.current.startTender('cash'); });
      act(() => { id = result.current.addTender({ method: 'cash', amountMinor, units }); });
      return id;
    },
    complete: () => act(async () => { result.current.complete(); }),
    coupon: (answer: string | null) => act(async () => { expect(await result.current.applyCoupon('ten')).toBe(answer); }),
    /** Nothing was paid and the cart is where it was, with the sentence shown. */
    refused(sentence: string) {
      expect(result.current.error).toBe(sentence);
      expect(result.current.order.payments).toEqual([]);
      expect(result.current.stage.kind).toBe('cart');
    },
  };
  return t;
}
type Till = ReturnType<typeof till>;
/** Every way a new payment enters a sale in the cart. */
const entries: [string, (t: Till) => void][] = [
  ['startTender cash', (t) => t.sale().startTender('cash')],
  ['startTender external', (t) => t.sale().startTender('external')],
  ['addTender cash', (t) => { expect(t.sale().addTender({ method: 'cash', amountMinor: 100 })).toBeNull(); }],
  ['addTender external', (t) => { expect(t.sale().addTender({ method: 'external', amountMinor: 100 })).toBeNull(); }],
  ['setTender', (t) => t.sale().setTender({ method: 'cash', amountMinor: 100 })],
];

describe('RLS1 setQuantity', () => {
  it('makes a line a returned one, and a sold one again', () => {
    const t = till(), { back } = t.exchange(2);
    expect(t.quantities()).toEqual([2, -1]);
    expect(t.sale().order.totalMinor).toBe(1900);
    expect(t.set(back, 3)).toBeNull();
    expect(t.sale().order.totalMinor).toBe(3900);
    expect(t.set(back, 0)).toBeNull();
    expect(t.quantities()).toEqual([2]);
  });

  it('a scan of the returned product makes a new sold line, and the next one raises that', () => {
    const t = till(), id = t.add();
    t.set(id, -2);
    t.add();
    expect(t.quantities()).toEqual([-2, 1]);
    t.add();
    expect(t.quantities()).toEqual([-2, 2]);
  });

  it('refuses a negative part quantity; without the capability any negative removes the line, as before', () => {
    const t = till(), id = t.add();
    expect(t.set(id, -1.5)).toBe(INVALID_QUANTITY);
    expect(t.sale().error).toBe(INVALID_QUANTITY);
    expect(t.quantities()).toEqual([1]);
    const without = till({ capabilities: off });
    for (const quantity of [-1, -1.5]) expect(without.set(without.add(), quantity)).toBeNull();
    expect(without.quantities()).toEqual([]);
  });
});

describe('RLS2 a returned line and a coupon', () => {
  const discountCodes = (find = async (code: string) => code === 'ten' ? ten : null) =>
    createDiscountCodes({ find, productCategories: async () => new Map<number, { id: number }[]>() });

  it('refuses the return while a coupon is on the sale, and takes it once the coupon is off', async () => {
    const t = till({ discountCodes: discountCodes() }), id = t.add();
    await t.coupon(null);
    const before = t.sale().order;
    expect(t.set(id, -1)).toBe(RETURN_WITH_COUPON);
    expect(t.sale().error).toBe(RETURN_WITH_COUPON);
    expect(t.sale().order).toBe(before);
    act(() => { expect(t.sale().addCustomLine({ name: 'Item', priceMinor: 100, quantity: -1 })).toBe(RETURN_WITH_COUPON); });
    expect(t.sale().order).toBe(before);
    act(() => { t.sale().removeCoupon('ten'); });
    expect(t.set(id, -1)).toBeNull();
    expect(t.quantities()).toEqual([-1]);
  });

  it('refuses the return on a parked sale that carries its coupon', async () => {
    const plain = { pricesIncludeTax: false, ratesPpm: { default: 0 } };
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(plain) });
    const id = builder.addLine({ productId: '10', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR', taxInclusive: false } });
    builder.setCoupons(['ten'], { kind: 'store-priced', carried: true, basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([['ten', { couponId: '101', lines: [{ lineId: id, amountMinor: 100 }] }]]) });
    const saved = builder.getSnapshot();
    await writeOrderDraft(db.pos_drafts, saved);
    const { result } = renderHook(() => useSale({ currency: 'EUR' }, { registerId: 'r', cashierRef: '7', capabilities: on, returnLines: true, drafts: db.pos_drafts, autosave: false }),
      { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...plain}>{children}</TaxProvider> });
    await act(async () => { expect(await result.current.resume(saved.id)).toBeNull(); });
    expect(result.current.order).toMatchObject({ totalMinor: 1100, coupons: [{ code: 'ten', carried: true }] });
    act(() => { expect(result.current.setQuantity(id, -1)).toBe(RETURN_WITH_COUPON); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1]);
    expect(result.current.order.totalMinor).toBe(1100);
  });

  it('does not put a removed returned line back beside a coupon', async () => {
    const t = till({ discountCodes: discountCodes() }), { back } = t.exchange();
    const removal = t.sale().removal('line', back)!;
    act(() => { t.sale().remove(back); });
    await t.coupon(null);
    act(() => { expect(t.sale().restore(removal)).toBe(RETURN_WITH_COUPON); });
    expect(t.quantities()).toEqual([1]);
  });

  it('refuses a coupon while a line is returned, before looking it up', async () => {
    const find = vi.fn(async () => ten), t = till({ discountCodes: discountCodes(find) });
    t.exchange();
    await t.coupon(COUPON_WITH_RETURN);
    expect(find).not.toHaveBeenCalled();
    expect(t.sale().order.coupons).toBeUndefined();
  });

  it('refuses a coupon found after the line was returned', async () => {
    let found!: (coupon: SaleCoupon) => void;
    const t = till({ discountCodes: discountCodes(() => new Promise<SaleCoupon>((resolve) => { found = resolve; })) }), id = t.add();
    let answer!: Promise<string | null>;
    act(() => { answer = t.sale().applyCoupon('ten'); });
    await waitFor(() => expect(found).toBeDefined());
    expect(t.set(id, -1)).toBeNull();
    await act(async () => { found(ten); expect(await answer).toBe(COUPON_WITH_RETURN); });
    expect(t.sale().order.coupons).toBeUndefined();
    expect(t.quantities()).toEqual([-1]);
  });
});

describe('RLS3 below zero, and exactly zero', () => {
  it.each(entries)('no payment by %s, nor once the store takes no returned line', (_name, enter) => {
    const below = till(), gone = till();
    below.belowZero();
    act(() => enter(below));
    below.refused(SALE_BELOW_ZERO);
    gone.exchange();
    gone.use(off);
    act(() => enter(gone));
    gone.refused(RETURN_LINES_UNAVAILABLE);
  });

  it('no payment through a tender gate, before it is asked or while it runs', async () => {
    const tenderGate = vi.fn(async (): Promise<string | null> => null), t = till({ tenderGate });
    const back = t.belowZero();
    await act(async () => { t.sale().startTender('cash'); });
    t.refused(SALE_BELOW_ZERO);
    expect(tenderGate).not.toHaveBeenCalled();
    t.set(back, 1);
    tenderGate.mockImplementation(async () => { t.sale().setQuantity(back, -1); return null; });
    await act(async () => { t.sale().startTender('cash'); });
    await waitFor(() => t.refused(SALE_BELOW_ZERO));
    expect(tenderGate).toHaveBeenCalledOnce();
  });

  it('no payment by an entered payment the cashier confirms on a resumed sale', async () => {
    const t = till();
    t.belowZero();
    const { order } = t.sale();
    await writeOrderDraft(db.pos_drafts, order, undefined, { enteredPayment: { paymentId: 'pay', registerId: 'r', method: 'external', amountMinor: 100, at: new Date().toISOString() } });
    const next = till();
    await act(async () => { expect(await next.sale().resume(order.id)).toBeNull(); });
    act(() => { expect(next.sale().settleEnteredPayment(true)).toBe(SALE_BELOW_ZERO); });
    expect(next.sale().order.payments).toEqual([]);
  });

  it('is not completed', async () => {
    const t = till();
    t.belowZero();
    await t.complete();
    t.refused(SALE_BELOW_ZERO);
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
  });

  it('exactly 0 completes without a payment', async () => {
    const t = till();
    t.add();
    t.set(t.add(mug), -1);
    act(() => { t.sale().addCustomLine({ name: 'Back', priceMinor: 700, quantity: -1 }); });
    expect(t.sale().order.totalMinor).toBe(0);
    await act(async () => { t.sale().startTender('cash'); });
    await t.complete();
    await waitFor(() => expect(t.onSaleCompleted).toHaveBeenCalledOnce());
    expect(t.onSaleCompleted.mock.calls[0][0]).toMatchObject({ totalMinor: 0, payments: [] });
  });

  it('above 0 takes cash and completes', async () => {
    const t = till();
    t.exchange();
    expect(t.pay(700)).not.toBeNull();
    await t.complete();
    await waitFor(() => expect(t.onSaleCompleted).toHaveBeenCalledOnce());
    expect(t.onSaleCompleted.mock.calls[0][0].lines.map((line) => [line.quantity, line.netMinor])).toEqual([[1, 1200], [-1, -500]]);
  });
});

describe('RLS4 the store stops taking returned lines', () => {
  it('no completion, a held payment can be cancelled, and the sale goes on without the line', async () => {
    const t = till(), { back } = t.exchange(), paid = t.pay(700)!;
    t.use(off);
    await t.complete();
    expect(t.sale().error).toBe(RETURN_LINES_UNAVAILABLE);
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
    act(() => { expect(t.sale().voidTender(paid)).toBe(true); });
    act(() => { t.sale().cancelTender(); });
    expect(t.set(back, 0)).toBeNull();
    expect(t.pay(1200)).not.toBeNull();
  });

  it('a new customer keeps the returned line in the cart', () => {
    const t = till();
    t.exchange();
    t.use(off);
    act(() => { t.sale().setCustomer({ id: '1', name: 'Pat', taxExempt: true } as never); });
    expect(t.quantities()).toEqual([1, -1]);
    expect(t.sale().order.totalMinor).toBe(700);
  });
});

describe('RLS5 stock and split by items', () => {
  it('asks no stock for a returned line, and makes no room with it', () => {
    const t = till({ stockFor: () => ({ manage: true, quantity: 1, inStock: true, backorders: 'no' }) as never }, { preventOverselling: true });
    const back = t.add();
    expect(t.set(back, -5)).toBeNull();
    const sold = t.add();
    expect(t.quantities()).toEqual([-5, 1]);
    expect(t.set(sold, 2)).toMatch(/1/);
    expect(t.quantities()).toEqual([-5, 1]);
    expect(t.set(back, 1)).not.toBeNull();
    expect(t.quantities()).toEqual([-5, 1]);
  });

  it('takes no payment by items', () => {
    const t = till(), { id } = t.exchange(2);
    expect(t.pay(1200, { [id]: 1 })).toBeNull();
    expect(t.sale().order.payments).toEqual([]);
    expect(t.pay(1200)).not.toBeNull();
  });
});

describe('RLS6 park and resume', () => {
  async function parked() {
    const t = till();
    t.exchange(2);
    const { order } = t.sale();
    await act(async () => { expect(await t.sale().park()).toBeNull(); });
    return order;
  }

  it('comes back with the same figures', async () => {
    const saved = await parked(), t = till();
    await act(async () => { expect(await t.sale().resume(saved.id)).toBeNull(); });
    expect(t.quantities()).toEqual([2, -1]);
    expect(t.sale().order).toMatchObject({ id: saved.id, totalMinor: 1900, taxMinor: 0, display: saved.display });
  });

  it('stays parked when the store takes no returned line', async () => {
    const saved = await parked(), t = till({ capabilities: off });
    await act(async () => { expect(await t.sale().resume(saved.id)).toBe(PARKED_SALE_SETTINGS_CHANGED_DISCARD); });
    expect(t.quantities()).toEqual([]);
    expect(await db.pos_drafts.findOne(saved.id).exec()).not.toBeNull();
  });
});

describe('RLS7 cash rounding to 5 with a returned line', () => {
  const cash = paymentMethodOf('cash'), rounding = { mode: 'nearest' as const, incrementMinor: 5 };
  const paymentMethods = [{ ...cash, defaults: { ...cash.defaults, rounding } }];
  const pay = (t: Till, amountMinor: number) => act(() => { t.sale().startTender('cash'); t.sale().addTender({ method: 'cash', amountMinor, rounding }); });
  /** One shirt at 12.00 sold and `back` given back at that price. */
  function rounded(back: number) {
    const t = till({ paymentMethods, capabilities: { ...on, cashRounding: true } as never });
    t.add();
    act(() => { t.sale().addCustomLine({ name: 'Back', priceMinor: back, quantity: -1 }); });
    return t;
  }

  it('takes the rounded amount for what is left and completes', async () => {
    const t = rounded(498);
    expect(t.sale().order.totalMinor).toBe(702);
    pay(t, 702);
    expect(t.sale().order).toMatchObject({ balanceDueMinor: 0, totalMinor: 700, payments: [{ method: 'cash', amountMinor: 700 }], cashRoundings: [{ minor: -2 }] });
    await t.complete();
    await waitFor(() => expect(t.onSaleCompleted).toHaveBeenCalledOnce());
    expect(t.onSaleCompleted.mock.calls[0][0]).toMatchObject({ totalMinor: 700 });
  });

  it('a total that rounding takes to 0 takes no cash, says so, and is not completed unpaid (#3183)', async () => {
    const t = rounded(1198);
    expect(t.sale().order.totalMinor).toBe(2);
    pay(t, 2);
    expect(t.sale().error).toBe('This sale rounds to nothing in cash: take it by another method.');
    expect(t.sale().order).toMatchObject({ totalMinor: 2, payments: [] });
    await t.complete();
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
  });

  it('a total just below 0 that rounding would take to 0 is still refused', async () => {
    const t = rounded(1202);
    expect(t.sale().order.totalMinor).toBe(-2);
    act(() => { t.sale().startTender('cash'); });
    t.refused(SALE_BELOW_ZERO);
    await t.complete();
    t.refused(SALE_BELOW_ZERO);
  });
});

describe('RLS8 the app starts again with the sale open', () => {
  const live = { session: { id: 's1', sessions: {} as never }, autosave: true };
  async function left() {
    await db.addCollections({ pos_orders: posOrderCollection() });
    const t = till({ ...live, orders: db.pos_orders as never });
    t.exchange(2);
    const { order } = t.sale();
    await waitFor(async () => {
      const saved = JSON.parse((await db.pos_drafts.findOne(order.id).exec())!.data);
      expect(saved.lineItems.map((line: { quantity: number }) => line.quantity)).toEqual([2, -1]);
    });
    cleanup();
    return order;
  }

  it('comes back in the cart', async () => {
    const order = await left(), t = till({ ...live, orders: db.pos_orders as never });
    await waitFor(() => expect(t.quantities()).toEqual([2, -1]));
    expect(t.sale().order).toMatchObject({ id: order.id, totalMinor: 1900 });
  });

  it('goes to Parked when the app does not yet know what the store takes, and opens from there once it does', async () => {
    const order = await left(), t = till({ ...live, orders: db.pos_orders as never, capabilities: undefined });
    await waitFor(() => expect(t.sale().demoted).toEqual([{ id: order.id, reason: 'not-restored' }]));
    expect(t.quantities()).toEqual([]);
    t.use(on);
    await act(async () => { expect(await t.sale().resume(order.id)).toBeNull(); });
    expect(t.quantities()).toEqual([2, -1]);
    expect(t.sale().order.totalMinor).toBe(1900);
  });
});

type Change = (builder: ReturnType<typeof createOrderBuilder>, shirtLine: string) => void;
/** Writes a parked sale of `sold` shirts and one mug given back; `change` puts more on it, `stale` marks its coupon prices so. Gives it as it reads back. */
async function stored(sold: number, taxed: Parameters<typeof createTaxContext>[0], change?: Change, options?: Parameters<typeof writeOrderDraft>[3], stale = false) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxed), allowReturnLines: true });
  const id = builder.addLine({ productId: '10', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' }, quantity: sold });
  builder.addLine({ productId: '20', name: 'Mug', unitPrice: { amount: 500, currency: 'EUR' }, quantity: -1 });
  change?.(builder, id);
  const saved = { ...builder.getSnapshot(), ...(stale ? { couponPricesStale: true as const } : {}) };
  await writeOrderDraft(db.pos_drafts, saved, undefined, options);
  return JSON.parse(JSON.stringify(saved)) as typeof saved;
}
const resume = (t: Till, id: string, answer: string | null = null) => act(async () => { expect(await t.sale().resume(id)).toBe(answer); });
/** A carried coupon of 1.00 on the shirt. The order builder makes this draft as it is; only the till refuses it beside a returned line. */
const carried: Change = (builder, shirtLine) => builder.setCoupons(['ten'], { kind: 'store-priced', carried: true, basis: couponPricingBasis(builder.getSnapshot()),
  priced: new Map([['ten', { couponId: '101', lines: [{ lineId: shirtLine, amountMinor: 100 }] }]]) });

describe('RLS9 a parked sale that holds a returned line and a carried coupon', () => {
  /** 12.00 less the coupon's 1.00, less 5.00 back. */
  async function opened(overrides: Partial<SaleOptions> = {}, options?: Parameters<typeof writeOrderDraft>[3]) {
    const saved = await stored(1, tax, carried, options);
    const t = till(overrides);
    await resume(t, saved.id);
    expect(t.quantities()).toEqual([1, -1]);
    expect(t.sale().order).toMatchObject({ totalMinor: 600, coupons: [{ code: 'ten', carried: true }] });
    return t;
  }

  it.each(entries)('opens, and takes no payment by %s', async (_name, enter) => {
    const t = await opened();
    act(() => enter(t));
    t.refused(RETURN_WITH_COUPON);
  });

  it('takes no payment through a tender gate, which is not asked, nor an entered one the cashier confirms', async () => {
    const tenderGate = vi.fn(async (): Promise<string | null> => null), gated = await opened({ tenderGate });
    await act(async () => { gated.sale().startTender('cash'); });
    gated.refused(RETURN_WITH_COUPON);
    expect(tenderGate).not.toHaveBeenCalled();
    const t = await opened({}, { enteredPayment: { paymentId: 'pay', registerId: 'r', method: 'external', amountMinor: 100, at: new Date().toISOString() } });
    act(() => { expect(t.sale().settleEnteredPayment(true)).toBe(RETURN_WITH_COUPON); });
    t.refused(RETURN_WITH_COUPON);
  });

  it('is not completed', async () => {
    const t = await opened();
    await t.complete();
    t.refused(RETURN_WITH_COUPON);
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
  });

  it('without the returned line the carried coupon is stale, and that is what it says', async () => {
    const t = await opened();
    act(() => { t.sale().remove(t.sale().order.lineItems[1].id); });
    expect(t.quantities()).toEqual([1]);
    act(() => { t.sale().startTender('cash'); });
    t.refused(COUPON_CARRY_STALE);
    act(() => { t.sale().setTender(null); }); // clears the error, so complete() has to set it
    expect(t.sale().error).toBeNull();
    await t.complete();
    t.refused(COUPON_CARRY_STALE);
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
  });
});

describe('RLS10 a parked sale with a returned line, once the store takes none', () => {
  /** Parked at 20 % tax, where this till's rate is 0: 24.00 less 5.00 back, and 3.80 tax. */
  const taxed = { ...tax, taxRates: { standard: [{ id: 1, code: 'VAT', label: 'VAT', rate: '20.0000', priority: 1, compound: false, shipping: true }] } };
  const card = { method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', amountMinor: 1000 } as const;
  const pending = () => stored(2, taxed, (builder) => { builder.addPayment(card); });
  function own(t: Till, saved: Awaited<ReturnType<typeof stored>>) {
    expect(t.quantities()).toEqual([2, -1]);
    expect(saved).toMatchObject({ totalMinor: 2280, taxMinor: 380, payments: [card] });
    expect(t.sale().order).toMatchObject({ id: saved.id, totalMinor: 2280, taxMinor: 380, display: saved.display, payments: saved.payments });
  }
  async function settling() {
    const saved = await pending(), t = till({ capabilities: off });
    await resume(t, saved.id);
    expect(t.sale()).toMatchObject({ settleOnly: true, error: SALE_SETTLE_ONLY });
    own(t, saved);
    return { saved, t };
  }

  it('opens settle only at its parked figures while a card payment is in motion', async () => { await settling(); });

  it('then takes no new payment, no change of a line and no completion', async () => {
    const { saved, t } = await settling(), before = t.sale().order, back = before.lineItems[1];
    const changes: [string, (t: Till) => unknown][] = [
      ...entries.filter(([name]) => !name.startsWith('startTender')), // opening the payment screen of a settle-only sale is allowed, and adds none
      ['setQuantity', () => { expect(t.sale().setQuantity(back.id, -2)).toBe(SALE_SETTLE_ONLY); }],
      ['remove', () => t.sale().remove(back.id)],
      ['complete', () => t.sale().complete()],
    ];
    for (const [name, change] of changes) {
      act(() => { t.sale().setTender(null); }); // clears the error, so each one has to set it
      expect(t.sale().error, name).toBeNull();
      await act(async () => change(t));
      expect(t.sale().error, name).toBe(SALE_SETTLE_ONLY);
      expect(t.sale().order, name).toEqual(before);
    }
    own(t, saved);
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
  });

  it('is parked again as it was, and opens settle only again', async () => {
    const { saved, t } = await settling();
    await act(async () => { expect(await t.sale().park()).toBeNull(); });
    expect(JSON.parse((await db.pos_drafts.findOne(saved.id).exec())!.data)).toMatchObject({ totalMinor: 2280, taxMinor: 380, lineItems: saved.lineItems, payments: saved.payments });
    const next = till({ capabilities: off });
    await resume(next, saved.id);
    expect(next.sale()).toMatchObject({ settleOnly: true, error: SALE_SETTLE_ONLY });
    own(next, saved);
  });

  it.each([['no payment', false, PARKED_SALE_SETTINGS_CHANGED_DISCARD], ['captured cash', true, PARKED_SALE_SETTINGS_CHANGED]] as const)('stays parked with %s on it', async (_name, paid, sentence) => {
    const saved = await stored(2, taxed, (builder) => { if (paid) builder.addPayment({ method: 'cash', amountMinor: 1000 }); });
    const copy = async () => (await db.pos_drafts.findOne(saved.id).exec())?.toJSON(), before = await copy(), t = till({ capabilities: off });
    await resume(t, saved.id, sentence);
    expect(t.sale().settleOnly).toBe(false);
    expect(t.quantities()).toEqual([]);
    expect(await copy()).toEqual(before);
  });

  it.each([
    ['voided', (t: Till, id: string) => t.sale().voidTender(id), PARKED_SALE_SETTINGS_CHANGED_DISCARD],
    ['captured', (t: Till, id: string) => t.sale().setTenderStatus(id, 'captured'), PARKED_SALE_SETTINGS_CHANGED],
  ] as const)('is parked once its payment is %s, and then stays parked', async (status, settle, sentence) => {
    const { saved, t } = await settling(), payments = [{ ...card, id: saved.payments[0].id, status }];
    act(() => { expect(settle(t, saved.payments[0].id)).toBe(true); });
    expect(t.sale().order.payments).toMatchObject(payments);
    await act(async () => { expect(await t.sale().park()).toBeNull(); });
    const copy = async () => (await db.pos_drafts.findOne(saved.id).exec())?.toJSON(), before = await copy(), next = till({ capabilities: off });
    expect(JSON.parse(before!.data)).toMatchObject({ totalMinor: 2280, taxMinor: 380, lineItems: saved.lineItems, payments });
    await resume(next, saved.id, sentence);
    expect(next.sale().settleOnly).toBe(false);
    expect(next.quantities()).toEqual([]);
    expect(await copy()).toEqual(before);
  });

  it('opens as an ordinary sale where the store takes returned lines', async () => {
    const saved = await pending(), t = till();
    await resume(t, saved.id);
    expect(t.sale()).toMatchObject({ settleOnly: false, error: null });
    own(t, saved);
  });

  it('RLS12 10: with a tender gate, its payment screen keeps its own sentence and the gate is not asked (#3653)', async () => {
    const saved = await pending(), tenderGate = vi.fn(async (): Promise<string | null> => null), t = till({ capabilities: off, tenderGate });
    await resume(t, saved.id);
    await act(async () => { t.sale().startTender('cash'); });
    for (const [name, enter] of entries.filter(([each]) => !each.startsWith('startTender'))) {
      act(() => { t.sale().setTender(null); }); // clears the error, so each one has to set it
      await act(async () => enter(t));
      expect(t.sale(), name).toMatchObject({ settleOnly: true, stage: { kind: 'tender' }, error: SALE_SETTLE_ONLY });
    }
    own(t, saved);
    expect(tenderGate).not.toHaveBeenCalled();
  });
});

describe('RLS11 a payment in motion on a sale whose returned line stops new money (#3648)', () => {
  const card = { method: 'external', methodId: 'card', captureMode: 'server', status: 'pending' } as const;
  const couponAndCard: Change = (builder, shirtLine) => { carried(builder, shirtLine); builder.addPayment({ ...card, amountMinor: 600 }); };
  /** Three mugs back: 3.00 below zero. */
  const belowAndCard: Change = (builder) => { builder.updateQuantity(builder.getSnapshot().lineItems[1].id, -3); builder.addPayment({ ...card, amountMinor: 100 }); };
  async function opened(change: Change, totalMinor: number, overrides: Partial<SaleOptions> = {}, stale = false) {
    const { id, payments } = await stored(1, tax, change, undefined, stale), t = till(overrides);
    await resume(t, id);
    expect(t.sale()).toMatchObject({ settleOnly: false, error: null, stage: { kind: 'cart' }, order: { totalMinor } });
    expect(t.sale().order.couponPricesStale).toBe(stale || undefined);
    expect(t.sale().order.payments).toEqual(payments);
    return { t, payments };
  }
  /** The payment screen opens with the sentence shown, and the payments are the ones that were there. */
  async function reaches(t: Till, payments: unknown, sentence: string, method: 'cash' | 'external' = 'cash') {
    expect(t.sale().error).toBeNull();
    await act(async () => { t.sale().startTender(method); });
    expect(t.sale()).toMatchObject({ stage: { kind: 'tender', method }, error: sentence, settleOnly: false });
    expect(t.sale().order.payments).toEqual(payments);
  }
  /** Cancels the payment on the payment screen and goes back to the cart, which drops the cancelled one. */
  function cancelled(t: Till) {
    act(() => { expect(t.sale().voidTender(t.sale().order.payments[0].id)).toBe(true); });
    expect(t.sale().order.payments).toMatchObject([{ ...card, status: 'voided' }]);
    act(() => { t.sale().cancelTender(); });
    expect(t.sale()).toMatchObject({ stage: { kind: 'cart' }, error: null });
  }

  it.each([['A: cash', 'cash', false], ['A: external', 'external', false], ['E: a stale coupon', 'cash', true]] as const)('%s: startTender opens the payment screen and adds none', async (_name, method, stale) => {
    const { t, payments } = await opened(couponAndCard, 600, {}, stale);
    await reaches(t, payments, RETURN_WITH_COUPON, method);
  });

  it('R: with a stale coupon as well, a cancelled payment leaves no message, as without one', async () => {
    const { t, payments } = await opened(couponAndCard, 600, {}, true);
    await reaches(t, payments, RETURN_WITH_COUPON);
    act(() => { expect(t.sale().voidTender(t.sale().order.payments[0].id)).toBe(true); });
    expect(t.sale()).toMatchObject({ stage: { kind: 'tender' }, error: null });
  });

  it('B: takes no new payment there and is not completed', async () => {
    const { t, payments } = await opened(couponAndCard, 600);
    await reaches(t, payments, RETURN_WITH_COUPON);
    const tries: [string, (t: Till) => unknown][] = [...entries.filter(([name]) => !name.startsWith('startTender')), ['complete', () => t.sale().complete()]];
    for (const [name, enter] of tries) {
      act(() => { t.sale().setTender(null); }); // clears the error, so each one has to set it
      expect(t.sale().error, name).toBeNull();
      await act(async () => enter(t));
      expect(t.sale().error, name).toBe(name === 'complete' ? PAYMENT_IN_MOTION : RETURN_WITH_COUPON);
      expect(t.sale().order.payments, name).toEqual(payments);
    }
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
  });

  it('C: once that payment is cancelled it takes none, as before, and can be left', async () => {
    const { t, payments } = await opened(couponAndCard, 600);
    await reaches(t, payments, RETURN_WITH_COUPON);
    cancelled(t);
    act(() => { t.sale().startTender('cash'); });
    t.refused(RETURN_WITH_COUPON);
    act(() => { expect(t.sale().newSale()).toBeNull(); });
    expect(t.quantities()).toEqual([]);
  });

  it('D: a tender gate is not asked', async () => {
    const tenderGate = vi.fn(async (): Promise<string | null> => null), { t, payments } = await opened(couponAndCard, 600, { tenderGate });
    await reaches(t, payments, RETURN_WITH_COUPON);
    expect(tenderGate).not.toHaveBeenCalled();
  });

  it('F, C2: below zero; with the payment cancelled and the returned line gone it is an ordinary sale', async () => {
    const { t, payments } = await opened(belowAndCard, -300);
    await reaches(t, payments, SALE_BELOW_ZERO);
    cancelled(t);
    act(() => { t.sale().remove(t.sale().order.lineItems[1].id); });
    act(() => { t.sale().startTender('cash'); });
    expect(t.sale()).toMatchObject({ stage: { kind: 'tender' }, error: null, order: { totalMinor: 1200, payments: [] } });
  });

  it('G: the store stops taking returned lines while the sale is open', async () => {
    const t = till();
    t.exchange();
    act(() => { t.sale().startTender('cash'); });
    act(() => { expect(t.sale().addTender({ ...card, amountMinor: 300 })).not.toBeNull(); });
    act(() => { t.sale().cancelTender(); });
    const { payments } = t.sale().order;
    expect(payments).toMatchObject([{ ...card, amountMinor: 300 }]);
    t.use(off);
    await reaches(t, payments, RETURN_LINES_UNAVAILABLE);
  });

  it('Q: the store stops taking them while a card payment is held, and that payment is then captured', async () => {
    const t = till();
    t.exchange();
    const { totalMinor } = t.sale().order;
    act(() => { t.sale().startTender('cash'); });
    act(() => { expect(t.sale().addTender({ ...card, amountMinor: totalMinor })).not.toBeNull(); });
    const { id } = t.sale().order.payments[0];
    act(() => { expect(t.sale().setTenderStatus(id, 'authorized')).toBe(true); });
    t.use(off);
    await act(async () => { await t.sale().complete(); });
    expect(t.sale()).toMatchObject({ stage: { kind: 'tender' }, order: { totalMinor, payments: [{ id, status: 'authorized' }] } });
    expect(t.sale().error).not.toBeNull();
    act(() => { expect(t.sale().setTenderStatus(id, 'captured')).toBe(true); });
    await act(async () => { await t.sale().complete(); });
    expect(t.sale()).toMatchObject({ error: RETURN_LINES_UNAVAILABLE, order: { totalMinor, payments: [{ id, status: 'captured' }] } });
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
    act(() => { t.sale().remove(t.sale().order.lineItems[1].id); });
    expect(t.sale().error).not.toBeNull();
    expect(t.sale().order).toMatchObject({ totalMinor, lineItems: [{}, { quantity: -1 }], payments: [{ id, status: 'captured' }] });
  });

  it('K: where nothing stops new money the gate is asked and the rest is filled in, as before', async () => {
    const tenderGate = vi.fn(async (): Promise<string | null> => null);
    const { t, payments } = await opened((builder) => { builder.addPayment({ ...card, amountMinor: 300 }); }, 700, { tenderGate });
    await act(async () => { t.sale().startTender('external'); });
    expect(tenderGate).toHaveBeenCalledTimes(1);
    expect(t.sale()).toMatchObject({ stage: { kind: 'tender', method: 'external' }, error: null });
    expect(t.sale().order.payments).toMatchObject([payments[0], { method: 'external', amountMinor: 400 }]);
  });

  it.each([
    ['L: a coupon', couponAndCard, 600, on, RETURN_WITH_COUPON],
    ['M: a total below zero', belowAndCard, -300, on, SALE_BELOW_ZERO],
    ['N: a store that takes none', (builder) => { builder.addPayment({ ...card, amountMinor: 300 }); }, 700, off, RETURN_LINES_UNAVAILABLE],
  ] as [string, Change, number, typeof off, string][])('%s: no gate is asked, and with the payment cancelled the payment screen still takes none', async (_name, change, totalMinor, capabilities, sentence) => {
    const tenderGate = vi.fn(async (): Promise<string | null> => null), { t, payments } = await opened(change, totalMinor, { tenderGate });
    t.use(capabilities);
    await reaches(t, payments, sentence, 'external');
    const takesNone = async (held: unknown) => {
      for (const [name, enter] of entries.filter(([each]) => !each.startsWith('startTender'))) {
        await act(async () => enter(t));
        expect(t.sale(), name).toMatchObject({ stage: { kind: 'tender' }, error: sentence });
        expect(t.sale().order.payments, name).toEqual(held);
      }
    };
    await takesNone(payments);
    act(() => { expect(t.sale().voidTender(t.sale().order.payments[0].id)).toBe(true); });
    const voided = t.sale().order.payments;
    expect(voided).toMatchObject([{ ...card, status: 'voided' }]);
    await takesNone(voided);
    await act(async () => { await t.sale().complete(); });
    expect(t.sale().error).toBe(sentence);
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
    expect(tenderGate).not.toHaveBeenCalled();
  });

  it.each([
    ['O: captured', 'captured', SALE_PARTLY_PAID],
    ['P: declined', 'failed', null],
  ] as const)('%s while the payment screen is open: the sale is not completed and the payment is kept on it', async (_name, status, leave) => {
    const { t, payments } = await opened(couponAndCard, 600);
    await reaches(t, payments, RETURN_WITH_COUPON);
    const { id } = t.sale().order.payments[0];
    act(() => { expect(t.sale().setTenderStatus(id, status)).toBe(true); });
    expect(t.sale().order.payments).toMatchObject([{ ...card, id, amountMinor: 600, status }]);
    await act(async () => { await t.sale().complete(); });
    expect(t.sale()).toMatchObject({ error: RETURN_WITH_COUPON, order: { totalMinor: 600, payments: [{ id, status }] } });
    expect(t.onSaleCompleted).not.toHaveBeenCalled();
    act(() => { expect(t.sale().newSale()).toBe(leave); });
    expect(t.sale().order.payments).toHaveLength(leave ? 1 : 0);
  });

  it.each([['captured cash', true], ['no payment', false]])('H: with %s it stays in the cart', async (_name, paid) => {
    const { t, payments } = await opened((builder, shirtLine) => { carried(builder, shirtLine); if (paid) builder.addPayment({ method: 'cash', amountMinor: 600 }); }, 600);
    expect(payments).toHaveLength(paid ? 1 : 0);
    act(() => { t.sale().startTender('cash'); });
    expect(t.sale()).toMatchObject({ stage: { kind: 'cart' }, error: RETURN_WITH_COUPON });
    expect(t.sale().order.payments).toEqual(payments);
  });

  describe('RLS12 that payment screen was opened without asking the tender gate (#3653)', () => {
    const pending = (amountMinor: number): Change => (builder) => { builder.addPayment({ ...card, amountMinor }); };
    const gate = (answer: string | null = null) => vi.fn(async (): Promise<string | null> => answer);
    const pay = (t: Till, method: 'cash' | 'external' = 'cash') => act(async () => { t.sale().startTender(method); });
    /** The store takes no returned lines, Pay opens the payment screen without the gate, then the store takes them again. */
    async function owed(change: Change = pending(300), answer: string | null = null) {
      const tenderGate = gate(answer), { t, payments } = await opened(change, 700, { tenderGate });
      t.use(off);
      await reaches(t, payments, RETURN_LINES_UNAVAILABLE);
      t.use(on);
      expect(tenderGate).not.toHaveBeenCalled();
      return { t, payments, tenderGate };
    }
    async function takesNone(t: Till, payments: unknown, sentence = TENDER_GATE_NOT_ASKED) {
      for (const [name, enter] of entries.filter(([each]) => !each.startsWith('startTender'))) {
        act(() => { t.sale().setTender(null); }); // clears the error, so each one has to set it
        expect(t.sale().error, name).toBeNull();
        await act(async () => enter(t));
        expect(t.sale(), name).toMatchObject({ stage: { kind: 'tender' }, error: sentence });
        expect(t.sale().order.payments, name).toEqual(payments);
      }
    }
    /** setTender, then addTender, each accepted beside the payments in `held`. */
    function takes(t: Till, held: readonly unknown[]) {
      act(() => { t.sale().setTender({ method: 'cash', amountMinor: 100 }); });
      expect(t.sale().error).toBeNull();
      expect(t.sale().order.payments).toMatchObject([...held, { method: 'cash', amountMinor: 100 }]);
      act(() => { t.sale().setTender(null); });
      act(() => { expect(t.sale().addTender({ method: 'cash', amountMinor: 200 })).not.toBeNull(); });
      expect(t.sale().error).toBeNull();
      expect(t.sale().order.payments).toMatchObject([...held, { method: 'cash', amountMinor: 200 }]);
    }

    it('1: takes no new money once the store takes returned lines again', async () => {
      const { t, payments, tenderGate } = await owed();
      await takesNone(t, payments);
      expect(tenderGate).not.toHaveBeenCalled();
    });

    it('2: Pay again from that screen asks the gate once, fills in the rest and takes money', async () => {
      const { t, payments, tenderGate } = await owed();
      await pay(t, 'external');
      expect(tenderGate).toHaveBeenCalledTimes(1);
      expect(t.sale()).toMatchObject({ stage: { kind: 'tender', method: 'external' }, error: null });
      expect(t.sale().order.payments).toMatchObject([payments[0], { method: 'external', amountMinor: 400 }]);
      takes(t, payments);
      expect(tenderGate).toHaveBeenCalledTimes(1);
    });

    it('3: a gate that refuses leaves the screen taking none', async () => {
      const { t, payments, tenderGate } = await owed(undefined, 'No');
      await pay(t);
      expect(tenderGate).toHaveBeenCalledTimes(1);
      expect(t.sale()).toMatchObject({ stage: { kind: 'tender' }, error: 'No' });
      await takesNone(t, payments);
    });

    it('4: a total below zero put right on that screen: none there, and Pay from the cart asks the gate and sells', async () => {
      const tenderGate = gate(), { t, payments } = await opened(belowAndCard, -300, { tenderGate });
      await reaches(t, payments, SALE_BELOW_ZERO);
      act(() => { expect(t.sale().voidTender(t.sale().order.payments[0].id)).toBe(true); });
      act(() => { t.sale().remove(t.sale().order.lineItems[1].id); });
      expect(t.sale().order.totalMinor).toBe(1200);
      await takesNone(t, []); // its setTender(null) drops the cancelled card
      act(() => { t.sale().cancelTender(); });
      expect(t.sale()).toMatchObject({ stage: { kind: 'cart' }, error: null });
      expect(tenderGate).not.toHaveBeenCalled();
      await pay(t);
      expect(tenderGate).toHaveBeenCalledTimes(1);
      act(() => { expect(t.sale().addTender({ method: 'cash', amountMinor: 1200 })).not.toBeNull(); });
      await t.complete();
      await waitFor(() => expect(t.onSaleCompleted).toHaveBeenCalledOnce());
    });

    it('5: without a gate in the app that screen takes new money, as before', async () => {
      const { t, payments } = await opened(pending(300), 700);
      t.use(off);
      await reaches(t, payments, RETURN_LINES_UNAVAILABLE);
      t.use(on);
      takes(t, payments);
    });

    it('6: a gate that passed is not owed when a refusal comes and goes on the screen', async () => {
      const tenderGate = gate(), { t, payments } = await opened(pending(300), 700, { tenderGate });
      await pay(t);
      t.use(off);
      t.use(on);
      takes(t, payments);
      expect(tenderGate).toHaveBeenCalledTimes(1);
    });

    it('7: while the store takes none, its own sentence is shown', async () => {
      const { t, payments } = await owed();
      t.use(off);
      await takesNone(t, payments, RETURN_LINES_UNAVAILABLE);
    });

    it('8: the card that was pending pays it all, so the sale completes', async () => {
      // A card payment of a provider completes only under a UUID (`legacyServerLeg`).
      const { t, tenderGate } = await owed((builder) => { builder.addPayment({ ...card, id: '0b3f6a52-6f0e-4c1b-9a57-3d2f8c1e7a40', amountMinor: 700 }); });
      act(() => { expect(t.sale().setTenderStatus(t.sale().order.payments[0].id, 'captured')).toBe(true); });
      await t.complete();
      await waitFor(() => expect(t.onSaleCompleted).toHaveBeenCalledOnce());
      expect(t.onSaleCompleted.mock.calls[0][0].payments).toMatchObject([{ method: 'external', amountMinor: 700 }]);
      expect(tenderGate).not.toHaveBeenCalled();
    });

    it('9: a payment added from the cart is not judged by the gate, as before', async () => {
      const { t, payments, tenderGate } = await owed();
      act(() => { t.sale().cancelTender(); });
      takes(t, payments);
      expect(t.sale().stage.kind).toBe('cart');
      expect(tenderGate).not.toHaveBeenCalled();
    });
  });
});

describe('RLS13 the app asks for returned lines and the store takes them', () => {
  it.each<[string, Partial<SaleOptions>]>([
    ['row 8: the app says nothing', { returnLines: undefined }], ['row 8: the app says no', { returnLines: false }],
    ['row 9: the store takes none', { capabilities: off }],
  ])('%s: a negative quantity removes the line', (_row, options) => {
    const t = till(options);
    t.set(t.add(), 2);
    expect(t.sale().returnLines).toBe(false);
    expect(t.set(t.add(mug), -1)).toBeNull();
    expect(t.quantities()).toEqual([2]);
    expect(t.sale().order.totalMinor).toBe(2400);
  });
  it('both: the result says so, and follows the store', () => {
    const t = till(), { back } = t.exchange(2);
    expect(t.sale().returnLines).toBe(true);
    t.use(off);
    expect(t.sale().returnLines).toBe(false);
    expect(t.set(back, -2)).toBeNull();
    expect(t.quantities()).toEqual([2]);
  });
});
