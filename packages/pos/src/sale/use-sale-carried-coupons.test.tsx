import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { registerSessionCreator } from '../register/schemas';
import { createTaxContext, TaxProvider } from '../tax';
import { createStorePricedDiscountCodes } from './store-priced-discount-codes';
import { COUPON_CARRIED, COUPON_CARRY_STALE, PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, useSale } from './use-sale';

const currency = 'EUR', code = 'refused-save';
const taxProps = { pricesIncludeTax: true, ratesPpm: { default: 190000 } };
const taxContext = createTaxContext(taxProps);
type SaleOptions = NonNullable<Parameters<typeof useSale>[1]>;
function draft(options: { taxClass?: string; unpaid?: boolean; paidMinor?: number } = {}): Order {
  const builder = createOrderBuilder({ currency, taxContext });
  const first = builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Inclusive', taxClass: options.taxClass,
    unitPrice: { amount: 1190, currency, taxInclusive: true } });
  const second = builder.addLine({ productId: 'p2', name: 'Exclusive',
    unitPrice: { amount: 500, currency, taxInclusive: false } });
  builder.setCoupons([code], { kind: 'store-priced', carried: true, basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([[code, { couponId: 'promo_1', lines: [{ lineId: first, amountMinor: 100 }, { lineId: second, amountMinor: 50 }] }]]) });
  if (!options.unpaid) builder.addPayment({ method: 'cash', status: 'captured', amountMinor: options.paidMinor ?? builder.getSnapshot().totalMinor });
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

  async function resume(saved = draft(), overrides: Partial<SaleOptions> = {}, answer: string | null = null) {
    await writeOrderDraft(db.pos_drafts, saved);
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
});
