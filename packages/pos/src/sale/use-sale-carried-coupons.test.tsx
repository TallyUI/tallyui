import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { defaultPaymentMethods } from '@tallyui/core';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { createSimulatedDriver, type CollectResult } from '../payment-driver';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { registerSessionCreator } from '../register/schemas';
import { createTaxContext, TaxProvider } from '../tax';
import { createStorePricedDiscountCodes } from './store-priced-discount-codes';
import { ADDRESS_CHANGE_REFUSED, COUPON_CARRIED, COUPON_CARRY_STALE, COUPONS_REPRICING, PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, PAYMENT_IN_MOTION, SALE_FINISHED_ELSEWHERE_NOT_TAKEN, SALE_UNCHECKED, useSale } from './use-sale';

const currency = 'EUR', code = 'refused-save';
const taxProps = { pricesIncludeTax: true, ratesPpm: { default: 190000 } };
const taxContext = createTaxContext(taxProps);
type SaleOptions = NonNullable<Parameters<typeof useSale>[1]>;
const card = { method: 'external', methodId: 'card', captureMode: 'server' } as const;
/** `held`: the second line is 2, so the coupon is stale, and a card payment of 10.00 is in motion. */
function draft(options: { taxClass?: string; unpaid?: boolean; paidMinor?: number } = {}, held?: 'pending' | 'authorized'): Order {
  const builder = createOrderBuilder({ currency, taxContext });
  const first = builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Inclusive', taxClass: options.taxClass,
    unitPrice: { amount: 1190, currency, taxInclusive: true } });
  const second = builder.addLine({ productId: 'p2', name: 'Exclusive',
    unitPrice: { amount: 500, currency, taxInclusive: false } });
  builder.setCoupons([code], { kind: 'store-priced', carried: true, basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([[code, { couponId: 'promo_1', lines: [{ lineId: first, amountMinor: 100 }, { lineId: second, amountMinor: 50 }] }]]) });
  if (!options.unpaid) builder.addPayment({ method: 'cash', status: 'captured', amountMinor: options.paidMinor ?? builder.getSnapshot().totalMinor });
  if (held) { builder.updateQuantity(second, 2); builder.addPayment({ ...card, status: held, amountMinor: 1000 }); }
  return builder.getSnapshot();
}
const figures = ({ subtotalMinor, discountMinor, taxMinor, totalMinor, display, coupons }: Order) =>
  ({ subtotalMinor, discountMinor, taxMinor, totalMinor, display, coupons });

describe('useSale carried coupons', () => {
  let db: RxDatabase;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `salecarried${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  });
  afterEach(async () => { cleanup(); await db.remove(); });

  async function resume(saved = draft(), overrides: Partial<SaleOptions> = {}, answer: string | null = null, stored?: Parameters<typeof writeOrderDraft>[3]) {
    await writeOrderDraft(db.pos_drafts, saved, undefined, stored);
    const price = vi.fn(async () => ({ priced: new Map() }));
    const discountCodes = { ...createStorePricedDiscountCodes({ price }), beforeResume: vi.fn(async () => {}) };
    const find = vi.spyOn(discountCodes, 'find'), apply = vi.spyOn(discountCodes, 'apply');
    const onSaleCompleted = vi.fn(async (order: PosOrder) => { await db.pos_orders.insert(order); });
    function Wrapper({ children }: { children: ReactNode }) {
      return <TaxProvider {...taxProps}>{children}</TaxProvider>;
    }
    const hook = renderHook(() => useSale({ currency }, { registerId: 'register-1', cashierRef: 'cashier@store.test',
      capabilities: { orderCreate: 12, coupons: true }, drafts: db.pos_drafts, discountCodes, onSaleCompleted, ...overrides }), { wrapper: Wrapper });
    await act(async () => { expect(await hook.result.current.resume(saved.id)).toBe(answer); });
    return { ...hook, saved, find, apply, price, beforeResume: discountCodes.beforeResume, onSaleCompleted };
  }

  it('U1: resumes and completes a carried draft without looking up or sending its code', async () => {
    const { result, saved, find, apply, price, beforeResume, onSaleCompleted } = await resume();
    expect(result.current.order.totalMinor).toBe(saved.totalMinor);
    expect(result.current.order.couponPricesStale).toBeUndefined();
    expect(result.current.error).toBeNull();
    await act(async () => { await result.current.complete(); });
    expect(result.current.error).toBeNull();
    expect(result.current.stage.kind).toBe('receipt');
    expect(onSaleCompleted).toHaveBeenCalledTimes(1);
    const stored = (await db.pos_orders.find().exec())[0].toJSON() as PosOrder;
    expect(stored.coupons?.[0].carried).toBe(true);
    expect(stored.totalMinor).toBe(saved.totalMinor);
    expect(JSON.stringify(toOrderCreateEnvelope(stored, 'device', 1, { maxVersion: 12 }).payload)).not.toContain(code);
    expect(find).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(price).not.toHaveBeenCalled();
    expect(beforeResume).not.toHaveBeenCalled();
  });

  it('U2: parks and resumes the carried figures and priced line amounts again', async () => {
    const { result, saved, find } = await resume();
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    const parked: Order = JSON.parse((await db.pos_drafts.findOne(saved.id).exec())!.toJSON().data);
    expect(figures(parked)).toEqual(figures(saved));
    await act(async () => { expect(await result.current.resume(saved.id)).toBeNull(); });
    expect(figures(result.current.order)).toEqual(figures(saved));
    expect(result.current.order.couponPricesStale).toBeUndefined();
    expect(result.current.error).toBeNull();
    expect(find).not.toHaveBeenCalled();
  });

  it('U3: refuses adding and removing coupons once the cash leg is voided', async () => {
    const { result, saved, find, apply } = await resume();
    act(() => { expect(result.current.voidTender(saved.payments[0].id)).toBe(true); });
    await act(async () => { expect(await result.current.applyCoupon('other')).toBe(COUPON_CARRIED); });
    act(() => { expect(result.current.removeCoupon(code)).toBe(COUPON_CARRIED); });
    expect(result.current.order.coupons).toEqual(saved.coupons);
    expect(find).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });

  it.each([false, true])('U4: a parked stale carried sale refuses tender and complete (gate: %s)', async (withGate) => {
    const saved = { ...draft(), couponPricesStale: true as const };
    const tenderGate = vi.fn(async () => null);
    const { result, onSaleCompleted } = await resume(saved, withGate ? { tenderGate } : {});
    expect(result.current.order.couponPricesStale).toBe(true);
    await act(async () => { await result.current.startTender('cash'); });
    expect(result.current.error).toBe(COUPON_CARRY_STALE);
    expect(result.current.stage).toEqual({ kind: 'cart' });
    expect(tenderGate).not.toHaveBeenCalled();
    await act(async () => { await result.current.complete(); });
    expect(result.current.error).toBe(COUPON_CARRY_STALE);
    expect(result.current.saving).toBe(false);
    expect(onSaleCompleted).not.toHaveBeenCalled();
    expect(await db.pos_orders.find().exec()).toHaveLength(0);
  });

  it('U6: an unpaid carried draft becomes stale only when the resumed tax rate changes', async () => {
    const saved = draft({ taxClass: 'standard', unpaid: true });
    expect(saved.payments).toEqual([]);
    expect(saved.lineItems[0].taxFromClass).toBe(true);
    expect(saved.lineItems[0].taxLines[0].ratePpm).toBe(190000);
    for (const ratePpm of [190000, 200000]) {
      const { result, unmount } = await resume(saved, {
        taxContextFor: () => ({ taxContext: createTaxContext({ ...taxProps, ratesPpm: { default: 190000, standard: ratePpm } }),
          location: { taxBasedOn: 'base', addressUsed: 'base', location: { country: 'DE', state: '', city: '', postcode: '' } } }),
      });
      expect(result.current.order.lineItems[0].taxLines[0].ratePpm).toBe(ratePpm);
      expect(result.current.order.couponPricesStale).toBe(ratePpm === 200000 ? true : undefined);
      if (ratePpm === 200000) {
        await act(async () => { await result.current.startTender('cash'); });
        expect(result.current.error).toBe(COUPON_CARRY_STALE);
      }
      unmount();
    }
  });

  // TallyUI#3184: a paid line restores from its parked rates without its class, which is not a change to the sale.
  function classDraft(paidMinor?: number) {
    const saved = draft({ taxClass: 'standard', paidMinor });
    expect(saved.lineItems[0].taxClass).toBe('standard');
    expect(saved.couponPricesStale).toBeUndefined();
    return saved;
  }

  it('U7: a part-paid carried sale with a class line resumes and takes the next tender', async () => {
    const { result, saved } = await resume(classDraft(500));
    expect(result.current.order.couponPricesStale).toBeUndefined();
    expect(figures(result.current.order)).toEqual(figures(saved));
    await act(async () => { await result.current.startTender('cash'); });
    expect(result.current.error).toBeNull();
    expect(result.current.stage.kind).toBe('tender');
  });

  it('U8: a fully paid carried sale with a class line resumes and completes', async () => {
    const { result, saved, onSaleCompleted } = await resume(classDraft());
    await act(async () => { await result.current.complete(); });
    expect(result.current.error).toBeNull();
    expect(result.current.stage.kind).toBe('receipt');
    expect(onSaleCompleted).toHaveBeenCalledTimes(1);
    const stored = (await db.pos_orders.find().exec())[0].toJSON() as PosOrder;
    expect(stored.totalMinor).toBe(saved.totalMinor);
  });

  it('U9: a part-paid carried sale with a class line parked and resumed again is still not stale', async () => {
    const { result, saved } = await resume(classDraft(500));
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    const parked: Order = JSON.parse((await db.pos_drafts.findOne(saved.id).exec())!.toJSON().data);
    expect(parked.couponPricesStale).toBeUndefined();
    await act(async () => { expect(await result.current.resume(saved.id)).toBeNull(); });
    expect(result.current.order.couponPricesStale).toBeUndefined();
    expect(figures(result.current.order)).toEqual(figures(saved));
  });

  // The review of #3187: parked while prices were without tax; the TaxProvider's prices include it, which moves the fee's tax.
  function feeDraft(paidMinor: number, tax: { taxClass?: string; taxRates?: { ratePpm: number }[] } = { taxClass: 'standard' }): Order {
    const builder = createOrderBuilder({ currency, taxContext: createTaxContext({ ...taxProps, pricesIncludeTax: false }) });
    const line = builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Tea', ...tax, unitPrice: { amount: 1000, currency } });
    builder.addFee({ name: 'Bag', amountMinor: 1000 });
    builder.setCoupons([code], { kind: 'store-priced', carried: true, basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([[code, { couponId: 'promo_1', lines: [{ lineId: line, amountMinor: 100 }] }]]) });
    builder.addPayment({ method: 'cash', status: 'captured', amountMinor: paidMinor });
    expect(builder.getSnapshot().totalMinor).toBe(2261);
    return builder.getSnapshot();
  }

  /** #3203: the resume was refused, so the cart is empty and the draft is parked as it was (`data`, else as it was first written). */
  async function expectRefused({ result, saved }: Awaited<ReturnType<typeof resume>>, data = JSON.stringify(saved)) {
    expect(result.current.order.id).not.toBe(saved.id);
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [], totalMinor: 0 });
    expect(result.current.error).toBeNull();
    expect(result.current.stage).toEqual({ kind: 'cart' });
    expect((await db.pos_drafts.findOne(saved.id).exec())?.toJSON().data).toBe(data);
  }

  it('P1: a part-paid carried sale resumed under a changed price setting is refused at resume', async () => {
    await expectRefused(await resume(feeDraft(500), {}, PARKED_SALE_SETTINGS_CHANGED));
  });

  it('P2: a paid carried sale resumed under a changed price setting is refused and stores no payment', async () => {
    const till = await resume(feeDraft(2261), {}, PARKED_SALE_SETTINGS_CHANGED);
    await expectRefused(till);
    expect(till.onSaleCompleted).not.toHaveBeenCalled();
    expect(await db.pos_orders.find().exec()).toHaveLength(0);
  });

  it('P2: the same sale under the unchanged setting completes and stores what was captured', async () => {
    const { result } = await resume(feeDraft(2261), {
      taxContextFor: () => ({ taxContext: createTaxContext({ ...taxProps, pricesIncludeTax: false }),
        location: { taxBasedOn: 'base', addressUsed: 'base', location: { country: 'DE', state: '', city: '', postcode: '' } } }),
    });
    await act(async () => { await result.current.complete(); });
    expect(result.current.error).toBeNull();
    const stored = (await db.pos_orders.find().exec())[0].toJSON() as PosOrder;
    expect([stored.totalMinor, ...stored.payments.map((payment) => payment.amountMinor)]).toEqual([2261, 2261]);
  });

  // #3188: money was taken, so a total other than the parked one refuses the sale, whether or not its line has a class.
  const base = { taxBasedOn: 'base', addressUsed: 'base', location: { country: 'DE', state: '', city: '', postcode: '' } } as const;
  /** The store's prices, without tax until `include()`; the options for a till that follows them. */
  function priceSetting() {
    const net = createTaxContext({ ...taxProps, pricesIncludeTax: false });
    let current = net;
    return { net, include: () => { current = taxContext; }, options: { taxContextFor: () => ({ taxContext: current, location: base }) } };
  }
  async function parkAndExpectRefused(till: Awaited<ReturnType<typeof resume>>, message = PARKED_SALE_SETTINGS_CHANGED) {
    const { result, saved } = till;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    const { data } = (await db.pos_drafts.findOne(saved.id).exec())!.toJSON();
    expect(figures(JSON.parse(data))).toEqual(figures(saved));
    await act(async () => { expect(await result.current.resume(saved.id)).toBe(message); });
    await expectRefused(till, data);
  }

  it.each([['M1', 2261], ['M2', 500]] as const)('%s: a paid sale of %i without a class is refused at resume once prices include tax', async (_name, paidMinor) => {
    const saved = feeDraft(paidMinor, { taxRates: [{ ratePpm: 190000 }] });
    expect(saved.lineItems[0].taxClass).toBeUndefined();
    await expectRefused(await resume(saved, {}, PARKED_SALE_SETTINGS_CHANGED));
  });

  it.each([['M6', 2261], ['M7', 500]] as const)('%s: a paid class sale of %i parked twice is refused at resume once prices include tax', async (_name, paidMinor) => {
    const store = priceSetting();
    const till = await resume(feeDraft(paidMinor), store.options);
    expect(till.result.current.order.couponPricesStale).toBeUndefined();
    store.include();
    await parkAndExpectRefused(till);
  });

  /** A paid tax-exempt sale the store refused, stored by a till before pos 5.10.0 (no `taxedRates`) and reopened. */
  async function reopenedExempt(net: ReturnType<typeof priceSetting>['net']): Promise<Order> {
    const capabilities = { orderCreate: 12, coupons: true, taxExempt: true, taxExemptCoupons: true } as const;
    const builder = createOrderBuilder({ currency, taxContext: net });
    const lineId = builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Tea', taxClass: 'standard', unitPrice: { amount: 1000, currency } });
    builder.addFee({ name: 'Bag', amountMinor: 1000 });
    builder.setCoupons([code], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([[code, { couponId: 'promo_1', lines: [{ lineId, amountMinor: 100 }] }]]) });
    builder.setTaxExempt(true);
    builder.addPayment({ method: 'cash', status: 'captured', amountMinor: 1900 });
    const stored = finalizeOrder(builder.getSnapshot(), { capabilities });
    const lines = stored.lines.map(({ taxedRates, ...line }) => { expect(taxedRates).toHaveLength(1); return line; });
    await db.pos_orders.insert({ ...stored, lines, syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' } });
    await db.addCollections({ register_sessions: registerSessionCreator() });
    const id = await reopenRefusedOrder(stored.id, { orders: db.pos_orders, drafts: db.pos_drafts, sessions: db.register_sessions, taxContext: net, capabilities });
    const draft: Order = JSON.parse((await db.pos_drafts.findOne(id).exec())!.toJSON().data);
    expect(draft).toMatchObject({ taxExempt: true, totalMinor: 1900, coupons: [{ carried: true }] });
    return draft;
  }

  it('M9: a reopened exempt sale parked twice is refused at resume once prices include tax and the exemption goes', async () => {
    const store = priceSetting();
    const till = await resume(await reopenedExempt(store.net), { ...store.options,
      capabilities: { orderCreate: 12, coupons: true, taxExempt: true, taxExemptCoupons: true } });
    expect(till.result.current.order).toMatchObject({ taxExempt: true, totalMinor: 1900 });
    expect(till.result.current.order.couponPricesStale).toBeUndefined();
    store.include();
    // Its only payment came with the refused order, so the sale can be discarded without a manager.
    await parkAndExpectRefused(till, PARKED_SALE_SETTINGS_CHANGED_DISCARD);
  });

  it('N9: a reopened exempt sale whose exemption is no longer offered is refused at resume and shows no notice', async () => {
    const store = priceSetting();
    // #3203: taxed again it would owe 22.61 where 19.00 was paid, so it is refused now and shows no notice.
    await expectRefused(await resume(await reopenedExempt(store.net), store.options, PARKED_SALE_SETTINGS_CHANGED_DISCARD));
  });

  it('retax keeps carried coupons and marks them stale even when the new context has the same rates', async () => {
    const nextTax = createTaxContext(taxProps);
    const { result, saved, find, price } = await resume(draft(), {
      taxContextFor: (customer) => ({ taxContext: customer ? nextTax : taxContext,
        location: { taxBasedOn: 'base', addressUsed: 'base', location: { country: 'DE', state: '', city: '', postcode: '' } } }),
    });
    act(() => { expect(result.current.voidTender(saved.payments[0].id)).toBe(true); });
    act(() => { result.current.setCustomer({ id: 'customer-2', name: 'Ada' }); });
    expect(result.current.order.customer?.id).toBe('customer-2');
    expect(result.current.order.coupons).toEqual(saved.coupons);
    expect(result.current.order.couponPricesStale).toBe(true);
    await act(async () => { await result.current.startTender('cash'); });
    expect(result.current.error).toBe(COUPON_CARRY_STALE);
    expect(find).not.toHaveBeenCalled();
    expect(price).not.toHaveBeenCalled();
  });

  describe('no new money on a stale carried coupon, and a payment in motion stays in reach (#3652, #3654)', () => {
    type Result = Awaited<ReturnType<typeof resume>>['result'];
    const unpaidStale = (): Order => ({ ...draft({ unpaid: true }), couponPricesStale: true });
    /** Each way new money enters a sale past startTender. */
    const entries: [string, (result: Result) => void][] = [
      ['addTender card', (result) => { expect(result.current.addTender({ ...card, status: 'pending', amountMinor: 1000 })).toBeNull(); }],
      ['addTender cash', (result) => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); }],
      ['addTender external', (result) => { expect(result.current.addTender({ method: 'external', amountMinor: 500 })).toBeNull(); }],
      ['setTender external', (result) => result.current.setTender({ method: 'external', amountMinor: 500 })],
    ];
    function takesNone(result: Result) {
      const { stage, order: { payments } } = result.current, held = payments.filter((payment) => payment.status !== 'voided');
      for (const [name, enter] of entries) {
        act(() => { result.current.setTender(null); }); // clears the error, so each one has to set it
        expect(result.current.error, name).toBeNull();
        act(() => enter(result));
        expect(result.current.error, name).toBe(COUPON_CARRY_STALE);
        expect(result.current.stage, name).toEqual(stage);
        expect(result.current.order.payments, name).toEqual(held);
      }
    }
    const quantity = (result: Result, value: number) => act(() => { expect(result.current.setQuantity(result.current.order.lineItems[1].id, value)).toBeNull(); });
    /** A customer with the same rates: the carried coupon is stale until the customer is taken off again. */
    const ada = { id: 'customer-2', name: 'Ada' };
    const pick = (result: Result, customer: typeof ada | null) => act(() => { result.current.setCustomer(customer); });
    const voidCard = (result: Result) => act(() => { expect(result.current.voidTender(result.current.order.payments[0].id)).toBe(true); });
    const addCard = (result: Result) => act(() => { expect(result.current.addTender({ ...card, status: 'pending', amountMinor: 1000 })).not.toBeNull(); });
    /** Pay with cash, then the second line goes to 2 on the payment screen. */
    async function staleOnScreen() {
      const till = await resume(draft({ unpaid: true })), { result } = till;
      expect(result.current.order).toMatchObject({ totalMinor: 1626, payments: [] });
      act(() => { result.current.startTender('cash'); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender', method: 'cash' }, error: null });
      quantity(result, 2);
      expect(result.current.order).toMatchObject({ totalMinor: 2221, couponPricesStale: true });
      return till;
    }
    /** The parked stale sale with the card on it, resumed, and its payment screen opened with Pay. */
    async function opened(method: 'cash' | 'external' = 'cash', status: 'pending' | 'authorized' = 'pending', overrides: Partial<SaleOptions> = {}) {
      const till = await resume(draft({ unpaid: true }, status), overrides), { result } = till;
      expect(result.current).toMatchObject({ settleOnly: false, error: null, stage: { kind: 'cart' }, order: { totalMinor: 2221, couponPricesStale: true } });
      const { payments } = result.current.order;
      expect(payments).toMatchObject([{ ...card, status, amountMinor: 1000 }]);
      await act(async () => { result.current.startTender(method); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender', method }, error: COUPON_CARRY_STALE, order: { totalMinor: 2221 } });
      expect(result.current.order.payments).toEqual(payments);
      return till;
    }

    it('SCP1: a sale that goes stale on the payment screen takes no payment there', async () => {
      const { result } = await staleOnScreen();
      takesNone(result);
      expect(result.current).toMatchObject({ stage: { kind: 'tender', method: 'cash' }, order: { payments: [] } });
    });

    it('SCP2: with the quantity put back it takes the payment and completes', async () => {
      const { result, onSaleCompleted } = await staleOnScreen();
      takesNone(result);
      quantity(result, 1);
      expect(result.current.order.couponPricesStale).toBeUndefined();
      act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 1626 })).not.toBeNull(); });
      expect(result.current.error).toBeNull();
      await act(async () => { await result.current.complete(); });
      expect(result.current).toMatchObject({ stage: { kind: 'receipt' }, error: null });
      expect(onSaleCompleted).toHaveBeenCalledTimes(1);
    });

    it.each([['SCP3', 'external', 'pending'], ['SCP3', 'cash', 'pending'], ['SCP7', 'external', 'authorized'], ['SCP7', 'cash', 'authorized']] as const)(
      '%s: Pay with %s opens the payment screen over a card that is %s, and fills nothing in', async (_name, method, status) => {
        await opened(method, status);
      });

    it.each([['SCP4', 'pending'], ['SCP7', 'authorized']] as const)('%s: that screen takes no new money beside a card that is %s', async (_name, status) => {
      const { result } = await opened('cash', status);
      takesNone(result);
      expect(result.current.order.payments).toMatchObject([{ ...card, status, amountMinor: 1000 }]);
    });

    it('SCP5: the card can be voided there; new money is still refused, and the cart refuses Pay as before', async () => {
      const { result } = await opened();
      act(() => { expect(result.current.voidTender(result.current.order.payments[0].id)).toBe(true); });
      expect(result.current.order.payments).toMatchObject([{ ...card, status: 'voided' }]);
      takesNone(result);
      act(() => { result.current.cancelTender(); });
      expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: null });
      act(() => { result.current.startTender('cash'); });
      expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: COUPON_CARRY_STALE, order: { payments: [] } });
    });

    it('SCP6: it is not completed, and says the payment is in progress, as before', async () => {
      const { result, onSaleCompleted } = await opened();
      await act(async () => { await result.current.complete(); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: PAYMENT_IN_MOTION, saving: false });
      expect(onSaleCompleted).not.toHaveBeenCalled();
      expect(await db.pos_orders.find().exec()).toHaveLength(0);
    });

    it('SCP8: a tender gate is not asked, and the coupon is the reason given', async () => {
      const tenderGate = vi.fn(async () => null), { result } = await opened('cash', 'pending', { tenderGate });
      takesNone(result);
      expect(tenderGate).not.toHaveBeenCalled();
    });

    it.each([['captured cash', 1], ['no payment', 0]] as const)('SCP9: with %s and nothing in motion Pay stays in the cart', async (_name, count) => {
      const { result } = await resume(count ? { ...draft({ paidMinor: 500 }), couponPricesStale: true } : unpaidStale());
      const { payments } = result.current.order;
      expect(payments).toHaveLength(count);
      act(() => { result.current.startTender('cash'); });
      expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: COUPON_CARRY_STALE });
      expect(result.current.order.payments).toEqual(payments);
    });

    it('SCP10: a coupon that is not carried and is being priced again stops Pay only', async () => {
      const builder = createOrderBuilder({ currency, taxContext });
      const lineId = builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Inclusive', unitPrice: { amount: 1190, currency, taxInclusive: true } });
      const price = vi.fn().mockResolvedValueOnce({ priced: new Map([['ten', { couponId: 'promo_2', lines: [{ lineId, amountMinor: 100 }] }]]) })
        .mockReturnValue(new Promise(() => {})); // the second answer never comes
      const { result } = await resume(builder.getSnapshot(), { discountCodes: createStorePricedDiscountCodes({ price }) });
      await act(async () => { expect(await result.current.applyCoupon('ten')).toBeNull(); });
      act(() => { expect(result.current.setQuantity(lineId, 2)).toBeNull(); });
      expect(result.current).toMatchObject({ couponsRepricing: true, order: { couponPricesStale: true } });
      act(() => { result.current.startTender('cash'); });
      expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: COUPONS_REPRICING });
      act(() => { result.current.setTender({ method: 'external', amountMinor: 500 }); });
      expect(result.current).toMatchObject({ error: null, order: { payments: [{ method: 'external', amountMinor: 500 }] } });
      act(() => { result.current.setTender(null); });
      act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
      expect(result.current).toMatchObject({ error: null, order: { payments: [{ method: 'cash', amountMinor: 500 }] } });
    });

    it('SCP12: a payment added from the cart, without Pay, is refused too', async () => {
      const { result } = await resume(unpaidStale());
      takesNone(result);
      expect(result.current).toMatchObject({ stage: { kind: 'cart' }, order: { payments: [] } });
    });

    it('SCP14: taking the entered payment off is not refused', async () => {
      const { result } = await resume(draft({ unpaid: true }));
      act(() => { result.current.startTender('external'); });
      expect(result.current).toMatchObject({ error: null, order: { payments: [{ method: 'external', amountMinor: 1626 }] } });
      pick(result, ada);
      expect(result.current).toMatchObject({ error: COUPON_CARRY_STALE, order: { payments: [{ amountMinor: 1626 }], couponPricesStale: true } });
      act(() => { result.current.setTender(null); });
      expect(result.current).toMatchObject({ error: null, order: { payments: [], couponPricesStale: true } });
    });

    it('SCP15: a sale that goes stale on the payment screen says so at once', async () => {
      const { result } = await staleOnScreen();
      expect(result.current).toMatchObject({ stage: { kind: 'tender', method: 'cash' }, error: COUPON_CARRY_STALE, order: { payments: [] } });
    });

    it('SCP16: with the quantity put back the sentence goes, and the payment is taken', async () => {
      const { result } = await staleOnScreen();
      expect(result.current.error).toBe(COUPON_CARRY_STALE);
      quantity(result, 1);
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: null, order: { totalMinor: 1626 } });
      act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 1626 })).not.toBeNull(); });
      expect(result.current).toMatchObject({ error: null, order: { payments: [{ method: 'cash', amountMinor: 1626 }] } });
    });

    it('SCP17: with the quantity put back another message stays', async () => {
      const { result } = await staleOnScreen();
      act(() => { result.current.setTender(null); });
      expect(result.current.error).toBeNull();
      act(() => { expect(result.current.setAddresses({ country: 'DE' }, undefined)).toBe(false); });
      expect(result.current.error).toBe(ADDRESS_CHANGE_REFUSED);
      quantity(result, 1);
      expect(result.current.order.couponPricesStale).toBeUndefined();
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: ADDRESS_CHANGE_REFUSED });
    });

    it('SCP18: on the cart the same change says nothing', async () => {
      const { result } = await resume(draft({ unpaid: true }));
      quantity(result, 2);
      expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: null, order: { totalMinor: 2221, couponPricesStale: true } });
    });

    it('SCP19: a customer picked on the payment screen makes it stale and says so at once, and taken off again it goes', async () => {
      const { result } = await resume(draft({ unpaid: true }));
      act(() => { result.current.startTender('cash'); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: null });
      act(() => { result.current.setCustomer({ id: 'customer-2', name: 'Ada' }); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender', method: 'cash' }, error: COUPON_CARRY_STALE,
        order: { customer: { id: 'customer-2' }, couponPricesStale: true, payments: [] } });
      act(() => { result.current.setCustomer(null); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender', method: 'cash' }, error: null });
      expect(result.current.order.couponPricesStale).toBeUndefined();
    });

    it('SCP21: a coupon that is not carried goes stale on the payment screen without a sentence', async () => {
      const builder = createOrderBuilder({ currency, taxContext });
      const lineId = builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Inclusive', unitPrice: { amount: 1190, currency, taxInclusive: true } });
      const price = vi.fn().mockResolvedValueOnce({ priced: new Map([['ten', { couponId: 'promo_2', lines: [{ lineId, amountMinor: 100 }] }]]) })
        .mockReturnValue(new Promise(() => {})); // the second answer never comes
      const { result } = await resume(builder.getSnapshot(), { discountCodes: createStorePricedDiscountCodes({ price }) });
      await act(async () => { expect(await result.current.applyCoupon('ten')).toBeNull(); });
      act(() => { result.current.startTender('cash'); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: null });
      act(() => { expect(result.current.setQuantity(lineId, 2)).toBeNull(); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: null, order: { couponPricesStale: true, coupons: [{ code: 'ten' }] } });
    });

    it('SCP22: told, then put back on the cart, Pay again says nothing of it and another message stays', async () => {
      const { result } = await staleOnScreen();
      expect(result.current.error).toBe(COUPON_CARRY_STALE);
      act(() => { result.current.cancelTender(); });
      quantity(result, 1);
      expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: null });
      act(() => {
        result.current.startTender('cash');
        expect(result.current.setAddresses({ country: 'DE' }, undefined)).toBe(false); // in the same tick, so it stands when the effect runs
      });
      expect(result.current).toMatchObject({ stage: { kind: 'tender', method: 'cash' }, error: ADDRESS_CHANGE_REFUSED });
      act(() => { result.current.cancelTender(); });
      act(() => { result.current.startTender('cash'); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender', method: 'cash' }, error: null, order: { totalMinor: 1626, payments: [] } });
    });

    it('SCP23: the card voided on the payment screen, the sentence is still there', async () => {
      const { result } = await opened();
      voidCard(result);
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: COUPON_CARRY_STALE, order: { payments: [{ status: 'voided' }] } });
    });

    it('SCP24: the card voided under another message, the sentence takes its place', async () => {
      const { result } = await opened();
      act(() => { expect(result.current.setAddresses({ country: 'DE' }, undefined)).toBe(false); });
      expect(result.current.error).toBe(ADDRESS_CHANGE_REFUSED);
      voidCard(result);
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: COUPON_CARRY_STALE });
    });

    it('SCP25: the card voided under a dropped-reference message, that message stays', async () => {
      const { result } = await resume(draft({ unpaid: true }));
      act(() => { result.current.startTender('cash'); });
      addCard(result);
      pick(result, ada);
      act(() => { // in one tick, so the sale is stale before and after and the sentence is not told again
        result.current.setCustomer(null);
        expect(result.current.addTender({ method: 'external', amountMinor: 100, reference: 'a\u0000b' })).not.toBeNull();
        result.current.setCustomer(ada);
      });
      const dropped = result.current.error;
      expect(dropped).toContain("The terminal's payment reference couldn't be kept");
      voidCard(result);
      expect(result.current).toMatchObject({ error: dropped, order: { couponPricesStale: true, payments: [{ status: 'voided' }, { amountMinor: 100 }] } });
    });

    it('SCP26: the card voided, then the customer taken off: the sentence goes and payments are taken', async () => {
      const { result } = await resume(draft({ unpaid: true }));
      act(() => { result.current.startTender('cash'); });
      addCard(result);
      pick(result, ada);
      voidCard(result);
      expect(result.current.error).toBe(COUPON_CARRY_STALE);
      pick(result, null);
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: null });
      act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 1626 })).not.toBeNull(); });
      expect(result.current).toMatchObject({ error: null, order: { balanceDueMinor: 0 } });
    });

    it('SCP27: a card voided on a sale that is not stale leaves no message', async () => {
      const { result } = await resume(draft({ unpaid: true }));
      act(() => { result.current.startTender('cash'); });
      addCard(result);
      voidCard(result);
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: null, order: { payments: [{ status: 'voided' }] } });
    });

    it('SCP33: the card voided on the cart leaves no message: the sentence is for the payment screen', async () => {
      const { result } = await resume(draft({ unpaid: true }, 'pending'));
      expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: null, order: { couponPricesStale: true } });
      voidCard(result);
      expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: null, order: { couponPricesStale: true } });
    });

    /** A fresh carried sale on the payment screen and a press on Send, held at the read of the stored orders just before the reader is asked. */
    async function sent() {
      const till = await resume(draft({ unpaid: true }), { orders: db.pos_orders }), { result } = till;
      act(() => { result.current.startTender('cash'); });
      let letIn!: () => void, say!: (answer: CollectResult) => void, reply!: ReturnType<typeof result.current.collectTerminalLeg>;
      const held = new Promise<void>((resolve) => { letIn = resolve; }), storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
      const read = vi.spyOn(storage, 'query').mockImplementationOnce(async (prepared) => { await held; return query(prepared); });
      const collect = vi.fn(() => new Promise<CollectResult>((resolve) => { say = resolve; }));
      const [cash] = defaultPaymentMethods(), method = { ...cash, id: 'card', kind: 'card', capture: { ...cash.capture, mode: 'server' } } as typeof cash;
      act(() => { reply = result.current.collectTerminalLeg({ driver: { ...createSimulatedDriver(), collect }, method, amountMinor: 1626, transport: 'bluetooth' }); });
      await act(async () => { await vi.waitFor(() => expect(read).toHaveBeenCalled()); });
      expect(collect).not.toHaveBeenCalled();
      /** The read ends, and the reader is asked. */
      const asked = async () => {
        await act(async () => { letIn(); await vi.waitFor(() => expect(collect).toHaveBeenCalledTimes(1)); });
      };
      const captured = async () => {
        await act(async () => { say({ outcome: 'captured', amountMinor: 1626, providerRefs: { paymentIntentId: 'pi_new' }, receipt: {}, transport: 'bluetooth' }); await reply; });
        return reply;
      };
      const ended = async () => { await act(async () => { letIn(); await reply; }); return reply; };
      return { ...till, collect, asked, captured, ended };
    }

    // `ended` waits for the answer of Send, which a reader that was asked never gives: a till that asks it runs into the time limit.
    it('SCP28: a customer picked before the reader is asked: it is not asked, and the payment failed', async () => {
      const { result, collect, ended } = await sent();
      pick(result, ada);
      expect(await ended()).toMatchObject({ outcome: 'failed', failureReason: 'coupon_carry_stale', collect: null });
      expect(collect).not.toHaveBeenCalled();
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: COUPON_CARRY_STALE, order: { payments: [{ status: 'failed', amountMinor: 1626 }] } });
    });

    it('SCP29: the customer taken off again before the reader is asked: it is asked', async () => {
      const { result, asked, captured } = await sent();
      pick(result, ada);
      pick(result, null);
      await asked();
      expect(await captured()).toMatchObject({ outcome: 'captured' });
      expect(result.current).toMatchObject({ error: null, order: { balanceDueMinor: 0, payments: [{ status: 'captured' }] } });
    });

    it('SCP30: a customer picked while the reader collects: its answer is recorded', async () => {
      const { result, asked, captured } = await sent();
      await asked();
      pick(result, ada);
      expect(result.current.error).toBe(COUPON_CARRY_STALE);
      expect(await captured()).toMatchObject({ outcome: 'captured', failureReason: null });
      expect(result.current.order).toMatchObject({ couponPricesStale: true, payments: [{ status: 'captured', amountMinor: 1626, paymentIntentId: 'pi_new' }] });
    });

    it('SCP31: stale, and the read finds the order that finished the sale: that is the reason', async () => {
      const { result, saved, collect, ended } = await sent();
      await db.pos_orders.insert(finalizeOrder({ ...draft(), id: saved.id }, { capabilities: { orderCreate: 12, coupons: true } }));
      pick(result, ada);
      expect(await ended()).toMatchObject({ outcome: 'failed', failureReason: 'finished_elsewhere' });
      expect(collect).not.toHaveBeenCalled();
    });

    it('SCP32: a filled-in payment is not taken when Complete cannot read the stored orders of a stale sale', async () => {
      const options: Partial<SaleOptions> = { orders: db.pos_orders };
      const { result, rerender, onSaleCompleted } = await resume(draft({ unpaid: true }), options);
      act(() => { result.current.startTender('external'); });
      pick(result, ada);
      const { payments } = result.current.order;
      expect(payments).toMatchObject([{ method: 'external', amountMinor: 1626 }]);
      options.orders = null;
      rerender();
      await act(async () => { await result.current.complete(); });
      expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: SALE_UNCHECKED });
      expect(result.current.order.payments).toEqual(payments);
      expect(result.current.order.payments[0].takenAt).toBeUndefined();
      expect(onSaleCompleted).not.toHaveBeenCalled();
    });

    /** A sale the store refused and the till reopened, holding 5.00 of its cash. Its second line is 2, so the coupon is stale. */
    describe('and another order already finished it', () => {
      function reopened(held?: 'pending'): Order {
        const saved = draft({ paidMinor: 500 }, held ?? 'pending');
        const payments = saved.payments.filter((leg) => held || leg.method === 'cash').map((leg) => leg.method === 'cash' ? { ...leg, reopened: true as const } : leg);
        return { ...saved, payments };
      }
      /** The order of another copy of this sale, paid in cash. */
      const other = (saved: Order) => act(async () => {
        await db.pos_orders.insert(finalizeOrder({ ...draft(), id: saved.id }, { capabilities: { orderCreate: 12, coupons: true } }));
      });
      const found = async (result: Result) => {
        await act(async () => { await vi.waitFor(() => expect(result.current.finishedElsewhere).not.toBeNull()); });
        return result.current.finishedElsewhere;
      };

      it('SCP35: found on the payment screen: the coupon sentence goes, and does not come back with a voided card', async () => {
        const { result, saved } = await resume(reopened('pending'), { orders: db.pos_orders });
        await act(async () => { result.current.startTender('cash'); });
        expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: COUPON_CARRY_STALE, finishedElsewhere: null });
        await other(saved);
        await found(result);
        expect(result.current.error).toBeNull();
        act(() => { expect(result.current.voidTender(result.current.order.payments[1].id)).toBe(true); });
        expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: null });
        act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 100 })).toBeNull(); });
        expect(result.current.error).toBe(SALE_FINISHED_ELSEWHERE_NOT_TAKEN);
      });

      it('SCP36: found in the cart: Pay opens the screen for the card in progress without the coupon sentence', async () => {
        const { result, saved } = await resume(reopened('pending'), { orders: db.pos_orders });
        await other(saved);
        await found(result);
        await act(async () => { result.current.startTender('cash'); });
        expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: null });
      });

      it.each([['no gate', undefined], ['a tender gate', vi.fn(async () => null)]])('SCP37: Pay with %s is refused in the words of the finished sale', async (_name, tenderGate) => {
        const { result, saved } = await resume(reopened(), { orders: db.pos_orders, tenderGate });
        await other(saved);
        const sentence = await found(result);
        await act(async () => { result.current.startTender('cash'); });
        expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: sentence });
        if (tenderGate) expect(tenderGate).not.toHaveBeenCalled();
      });

      it('SCP38: Complete is refused in the words of the finished sale', async () => {
        const { result, saved, onSaleCompleted } = await resume(reopened('pending'), { orders: db.pos_orders });
        await act(async () => { result.current.startTender('cash'); });
        await other(saved);
        await found(result);
        act(() => { expect(result.current.voidTender(result.current.order.payments[1].id)).toBe(true); });
        const sentence = result.current.finishedElsewhere; // without the card, other words
        expect(sentence).not.toBeNull();
        await act(async () => { await result.current.complete(); });
        expect(result.current).toMatchObject({ stage: { kind: 'tender' }, saving: false, error: sentence });
        expect(onSaleCompleted).not.toHaveBeenCalled();
      });

      // `finishedElsewhere` is null while the till saves; 1.00 of cash from an earlier session gives Complete something to read first.
      it('SCP40: the coupon sentence is not shown while Complete reads either', async () => {
        const copy = reopened('pending'), [{ reopened: _, ...cash }] = copy.payments;
        const payments = [...copy.payments, { ...cash, id: '0d9a2f0e-7f43-4d0b-8a35-5b1c6c1e7a10', amountMinor: 100, sessionId: 'session-0' }];
        let answer!: (returned: boolean) => void;
        const earlierCashReturned = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
        const earlierCash = { sessionsOff: () => false, earlierCashReturned } as unknown as SaleOptions['earlierCash'];
        const { result, saved } = await resume({ ...copy, payments }, { orders: db.pos_orders, earlierCash });
        await act(async () => { result.current.startTender('cash'); });
        await other(saved);
        await found(result);
        act(() => { expect(result.current.voidTender(result.current.order.payments[1].id)).toBe(true); });
        const sentence = result.current.finishedElsewhere; // without the card, other words
        expect(sentence).not.toBeNull();
        let done!: Promise<unknown>;
        act(() => { done = Promise.resolve(result.current.complete()); });
        expect(earlierCashReturned).toHaveBeenCalledTimes(1);
        expect(result.current).toMatchObject({ saving: true, finishedElsewhere: null, error: null });
        await act(async () => { answer(false); await done; });
        expect(result.current).toMatchObject({ saving: false, error: sentence });
      });

      it('SCP39: a typed payment said to be taken is refused in the words of the finished sale', async () => {
        const enteredPayment = { paymentId: '6f1c1a52-3f0e-4a57-9d6b-0c9f5a1d2e3f', registerId: 'register-1', method: 'external', amountMinor: 700, at: '2027-01-01T09:00:00.000Z' } as const;
        const { result, saved } = await resume(reopened(), { orders: db.pos_orders }, null, { enteredPayment });
        expect(result.current.enteredPayment).toMatchObject({ amountMinor: 700 });
        await other(saved);
        const sentence = await found(result);
        act(() => { expect(result.current.settleEnteredPayment(true)).toBe(sentence); });
        expect(result.current.error).toBe(sentence);
        expect(result.current.order.payments).toEqual(saved.payments);
      });

      it.each(['Pay', 'Complete'])('SCP41: %s pressed in the cart first: the coupon sentence gives way when the other order arrives', async (button) => {
        const { result, saved } = await resume(reopened(), { orders: db.pos_orders });
        await act(async () => { if (button === 'Pay') result.current.startTender('cash'); else await result.current.complete(); });
        expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: COUPON_CARRY_STALE, finishedElsewhere: null });
        await other(saved);
        const sentence = await found(result);
        expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: sentence });
      });

      it('SCP42: the other order arrives while Complete reads: the refusal is in the words of the finished sale', async () => {
        const copy = reopened(), [{ reopened: _, ...cash }] = copy.payments;
        const payments = [...copy.payments, { ...cash, id: '0d9a2f0e-7f43-4d0b-8a35-5b1c6c1e7a10', amountMinor: 100, sessionId: 'session-0' }];
        let answer!: (returned: boolean) => void;
        const earlierCashReturned = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
        const earlierCash = { sessionsOff: () => false, earlierCashReturned } as unknown as SaleOptions['earlierCash'];
        const { result, saved } = await resume({ ...copy, payments }, { orders: db.pos_orders, earlierCash });
        let done!: Promise<unknown>;
        act(() => { done = Promise.resolve(result.current.complete()); });
        expect(result.current).toMatchObject({ saving: true, finishedElsewhere: null });
        await other(saved);
        await act(async () => { answer(false); await done; });
        const sentence = await found(result);
        expect(result.current).toMatchObject({ saving: false, error: sentence });
        act(() => { done = Promise.resolve(result.current.complete()); });
        expect(result.current).toMatchObject({ saving: true, error: null }); // nor does a second Complete bring it back while it reads
        await act(async () => { answer(false); await done; });
        expect(result.current).toMatchObject({ saving: false, error: sentence });
      });

      it('SCP43: any other message stays when the other order arrives', async () => {
        const { result, saved } = await resume(reopened('pending'), { orders: db.pos_orders });
        act(() => { result.current.remove(result.current.order.lineItems[0].id); });
        const message = result.current.error;
        expect(message).not.toBeNull();
        expect(message).not.toBe(COUPON_CARRY_STALE);
        await other(saved);
        expect(await found(result)).not.toBe(message);
        expect(result.current.error).toBe(message);
      });
    });
  });
});
