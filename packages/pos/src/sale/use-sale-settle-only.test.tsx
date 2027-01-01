import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf, type StoreSettings } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { useSaleDisplay } from '../customer-display';
import type { LogEntry } from '../logging';
import { couponPricingBasis, createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order, type OrderBuilder, type Payment } from '../order';
import { DisplayFiguresError } from '../order/order-builder';
import { draftKeeps, draftNeedsDiscardApproval, PARKED_PENDING_SETTINGS_CHANGED, restoreOrderDraft } from '../order/order-drafts';
import { useParkedSales } from '../order/use-parked-sales';
import type { CollectResult, PaymentDriver } from '../payment-driver';
import { finalizeOrder, posOrderCollection, type PosOrder } from '../pos-order';
import { uuidv7 } from '../pos-order/uuidv7';
import { buildReceiptData } from '../receipt/build-receipt-data';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, saleTaxContexts, TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import { createStorePricedDiscountCodes } from './store-priced-discount-codes';
import { PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_IN_MOTION, SALE_SETTLE_ONLY, SALE_SETTLE_ONLY_PARK, saleLogger, useSale } from './use-sale';

type Options = Partial<Parameters<typeof useSale>[1]>;
type Sale = { current: ReturnType<typeof useSale> };
/** The store's settings: prices without tax at 19 percent, unless a row changes them. */
const store = ({ incl = false, rate = 19, woo = false } = {}): StoreSettings => ({ currency: 'EUR', pricesIncludeTax: incl, taxRatesPpm: { default: rate * 10_000 },
  ...(woo ? { taxRates: { standard: [{ id: 1, code: 'VAT', label: 'VAT', rate: `${rate}.0000`, priority: 1, compound: false, shipping: true }] },
    taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false } } as Partial<StoreSettings> : {}) });
const OLD = store(), GROSS = store({ incl: true }), at = '2026-12-23T10:00:00.000Z';
/** A changed price mode moves the fee, and with it the total; the new rate is what an ordinary resume uses once nothing is paid. */
const NEW = store({ incl: true, rate: 25 });
const card = { method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', paymentIntentId: 'pi_1', amountMinor: 1500, takenAt: at } as const;
const manual = { method: 'external', methodId: 'card', status: 'pending', amountMinor: 1500, takenAt: at } as const;
const cash = { method: 'cash', status: 'captured', amountMinor: 500, takenAt: at } as const;
type Leg = Omit<Payment, 'id'>;
const session = { id: 's1', sessions: {} as RegisterSessionCollection };
const exemptable = { orderCreate: 12, coupons: true, taxExempt: true, taxExemptReason: 'required' } as const;

function withCoupon(builder: OrderBuilder) {
  const now = builder.getSnapshot();
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(now), priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: now.lineItems[0].id, amountMinor: 100 }] }]]) });
}
/** Two shirts at 10.00 and a taxable fee of 10.00, with these payments. */
function sale(from: StoreSettings, legs: readonly Leg[] = [card], change?: (builder: OrderBuilder) => void): Order {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(from)) });
  builder.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', quantity: 2, unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addFee({ name: 'Wrapping', amountMinor: 1000, taxStatus: 'taxable' });
  change?.(builder);
  for (const leg of legs) builder.addPayment(leg);
  return builder.getSnapshot();
}
/** Everything a payment does not change. */
const own = ({ totalMinor, taxMinor, subtotalMinor, discountMinor, pricesIncludeTax, taxRounding, display, coupons, couponPricesStale, discounts, lineItems, fees, taxExempt, taxExemptReason }: Order) => JSON.parse(JSON.stringify(
  { totalMinor, taxMinor, subtotalMinor, discountMinor, pricesIncludeTax, taxRounding, display, coupons, couponPricesStale, discounts, lineItems, fees, taxExempt, taxExemptReason }));
const pause = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

describe('a parked sale with a payment in progress whose figures moved opens settle only', () => {
  let db: RxDatabase;
  const errors: LogEntry[] = [];
  const reader = { provider: 'stripe_terminal', capabilities: { discovery: 'harness', cancel: 'app', refund: false }, availability: () => ({ available: true }),
    status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} },
    collect: vi.fn<PaymentDriver['collect']>(), settle: vi.fn<NonNullable<PaymentDriver['settle']>>() } satisfies PaymentDriver;
  const method = { ...paymentMethodOf('external'), capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } } as ReturnType<typeof paymentMethodOf>;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `settleonly${Math.random().toString(36).slice(2)}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
    errors.length = 0; reader.collect.mockReset(); reader.settle.mockReset();
    saleLogger.addSink({ id: 'settle-only', levels: ['error'], write: (entry) => errors.push(entry) });
  });
  afterEach(async () => { saleLogger.removeSink('settle-only'); cleanup(); await db.remove(); });

  function open(settings: StoreSettings, options: Options = {}) {
    return renderHook((later: Options) => useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12, coupons: true }, drafts: db.pos_drafts,
      orders: db.pos_orders, onSaleCompleted: async (sold: unknown) => { await db.pos_orders.insert(sold); }, ...options, ...later }),
    { initialProps: {}, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  }
  const draft = async (id: string) => (await db.pos_drafts.findOne(id).exec())?.toJSON();
  const resume = (result: Sale, id: string) => act(() => result.current.resume(id));
  const park = (result: Sale) => act(() => result.current.park());
  function expectOwn(result: Sale, order: Order) {
    expect(result.current.settleOnly).toBe(true);
    expect(own(result.current.order)).toEqual(own(order));
  }
  /** Parks `order`, resumes it under `settings` and expects it settle only at its own figures, with the one sentence. Its draft is kept, for it holds money; with autosave off it is removed. */
  async function settling(order: Order, settings = NEW, options: Options = {}, sentence = SALE_SETTLE_ONLY) {
    await writeOrderDraft(db.pos_drafts, order);
    const hook = open(settings, options);
    expect(await resume(hook.result, order.id)).toBeNull();
    expectOwn(hook.result, order);
    expect(hook.result.current.order.payments).toEqual(order.payments);
    expect(hook.result.current.error).toBe(sentence);
    if (options.autosave === false) expect(await draft(order.id)).toBeUndefined();
    else {
      const kept = JSON.parse((await draft(order.id))!.data);
      expect(kept).toMatchObject({ id: order.id, open: { at: expect.any(String) }, totalMinor: order.totalMinor, taxMinor: order.taxMinor }); // it holds money: the copy stays (#3606)
      expect(kept.payments).toEqual(JSON.parse(JSON.stringify(order.payments)));
    }
    expect(errors).toEqual([]);
    return { ...hook, order };
  }
  /** Parks `order`, resumes it and expects the refusal with the draft untouched. */
  async function refused(order: Order, settings: StoreSettings, sentence: string) {
    await writeOrderDraft(db.pos_drafts, order);
    const before = await draft(order.id), { result } = open(settings);
    expect(await resume(result, order.id)).toBe(sentence);
    expect(result.current.settleOnly).toBe(false);
    expect(result.current.order.lineItems).toEqual([]);
    expect(await draft(order.id)).toEqual(before);
  }
  const pendingLeg = (result: Sale) => result.current.order.payments.find((payment) => payment.status === 'pending' || payment.status === 'authorized')!.id;
  const check = (result: Sale, outcome: CollectResult['outcome']) => {
    reader.settle.mockResolvedValue({ outcome, amountMinor: null, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
    return act(() => result.current.settleTerminalLeg({ legId: pendingLeg(result), method, transport: 'network', driver: reader }));
  };
  const cancel = (result: Sale) => act(() => { expect(result.current.voidTender(pendingLeg(result))).toBe(true); });
  /** Opens the payment screen and goes back. */
  function visitPayments(result: Sale) {
    const { payments } = result.current.order;
    act(() => result.current.startTender('external'));
    expect(result.current).toMatchObject({ stage: { kind: 'tender' }, error: null });
    expect(result.current.order.payments).toEqual(payments); // no payment filled in
    act(() => result.current.cancelTender());
  }
  const discard = (id: string) => { const { result } = renderHook(() => useParkedSales(db.pos_drafts)); return result.current.discard(id); };
  const throwsToday = (order: Order, settings: StoreSettings) => expect(() => restoreOrderDraft(order, { currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settings)), ...draftKeeps(order) })).toThrow(DisplayFiguresError);

  it('says the settle-only and pending refusal sentences', () => {
    expect(SALE_SETTLE_ONLY_PARK).toBe("The store's settings changed since this sale was parked, so it can't be completed here. Park the sale.");
    expect(SALE_SETTLE_ONLY).toBe("The store's settings changed since this sale was parked, so it can't be completed here. Check or cancel the payment in progress, then park the sale.");
    expect(PARKED_PENDING_SETTINGS_CHANGED).toBe("The figures of this parked sale are not the same under the store's settings today, so it was not opened. It is still parked. It can be resumed once the settings are as they were when it was parked.");
  });

  it.each([[1, card], [2, { ...card, status: 'authorized' }]] as const)('STL row %s: a reader payment in progress, at its own figures', async (_row, leg) => {
    const { result } = await settling(sale(OLD, [leg]));
    expect(result.current.order).toMatchObject({ totalMinor: 3570, taxMinor: 570 });
  });

  it('SW4: cancelling one of two pending payments leaves one in progress', async () => {
    const { result } = await settling(sale(OLD, [card, manual]));
    cancel(result);
    expect(result.current.order.payments.map(leg => leg.status)).toEqual(['voided', 'pending']);
    act(() => result.current.setNote('n'));
    expect(result.current.error).toBe(SALE_SETTLE_ONLY);
  });

  it('SW5: Complete checks orders after cancellation and says to park the resumed sale', async () => {
    const { result } = await settling(sale(OLD, [card]), NEW, { orders: db.pos_orders });
    cancel(result);
    await act(() => result.current.complete());
    expect(result.current).toMatchObject({ settleOnly: true, error: SALE_SETTLE_ONLY_PARK, stage: { kind: 'cart' } });
    expect(await db.pos_orders.find().exec()).toEqual([]);
  });

  const exempt = (reason?: { text: string }) => (builder: OrderBuilder) => { builder.setTaxExempt(true); if (reason) builder.setTaxExemptReason(reason); };
  it.each([
    ['3: the exemption is not available', { orderCreate: 12 }, NEW, { text: 'Diplomat' }],
    ['4: the store takes no reasons', { orderCreate: 12, taxExempt: true }, NEW, { text: 'Diplomat' }],
    ['3: the store wants a reason it has not got', exemptable, NEW, undefined],
  ] as const)('STL row %s: an exempt sale stays as it was', async (_name, capabilities, settings, reason) => {
    const { result, order } = await settling(sale(OLD, [card], exempt(reason)), settings, { capabilities });
    expect(result.current.order).toMatchObject({ taxExempt: true, taxMinor: 0 });
    expect(result.current.order.taxExemptReason).toEqual(reason);
    expect(result.current.taxExemptReasonMissing).toBe(false);
    visitPayments(result);
    expectOwn(result, order);
  });

  it.each([['without to with tax', OLD, GROSS], ['with to without tax', GROSS, OLD]] as const)("STL row 5: today's figures do not add up, prices %s", async (_name, from, to) => {
    const order = sale(from, [card], withCoupon);
    throwsToday(order, to);
    const { result } = await settling(order, to);
    expect(result.current.order.pricesIncludeTax).toBe(from.pricesIncludeTax);
  });

  it.each([['generic to woocommerce', OLD, store({ woo: true, rate: 25 })], ['woocommerce to generic', store({ woo: true }), store({ rate: 25 })]] as const)('STL row 6: rounding %s', async (_name, from, to) => {
    const { result, order } = await settling(sale(from), to);
    expect(result.current.order.taxRounding).toEqual(order.taxRounding);
    cancel(result);
    expectOwn(result, order);
  });

  it('STL row 7: a kept coupon stays as parked, is not priced again, and the sale parks and opens the payment screen', async () => {
    const price = vi.fn(async () => ({ priced: new Map() }));
    const { result, order } = await settling(sale(OLD, [card], withCoupon), NEW, { discountCodes: createStorePricedDiscountCodes({ price }) });
    expect(result.current.order.couponPricesStale).toBeUndefined();
    visitPayments(result);
    cancel(result);
    await pause();
    expectOwn(result, order);
    expect(result.current.couponsRepricing).toBe(false);
    visitPayments(result);
    expect(price).not.toHaveBeenCalled();
    expect(await park(result)).toBeNull();
    expect(own(JSON.parse((await draft(order.id))!.data))).toEqual(own(order));
  });

  const exemptWithCoupon = (builder: OrderBuilder) => { builder.setTaxExempt(true); withCoupon(builder); };
  it.each([['do not add up', withCoupon, NEW], ['moved', exemptWithCoupon, OLD]] as const)('STL row 7: coupon prices that were waiting for the store when it was saved are not asked for, figures that %s', async (_name, change, settings) => {
    const price = vi.fn(async () => ({ priced: new Map() }));
    const saved = sale(OLD, [card], change), { exemptedFrom } = saved, stale = { couponPricesStale: true as const };
    const { result, order } = await settling({ ...saved, ...stale, ...(exemptedFrom ? { exemptedFrom: { ...exemptedFrom, ...stale } } : {}) }, settings, { discountCodes: createStorePricedDiscountCodes({ price }) });
    visitPayments(result);
    cancel(result);
    await pause();
    expectOwn(result, order);
    visitPayments(result);
    expect(price).not.toHaveBeenCalled();
    expect(await park(result)).toBeNull();
  });

  it('SCP34: with a stale carried coupon, one of two cards voided on the payment screen leaves no message', async () => {
    const saved = sale(OLD, [card, card], (builder) => {
      const now = builder.getSnapshot();
      builder.setCoupons(['save'], { kind: 'store-priced', carried: true, basis: couponPricingBasis(now), priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: now.lineItems[0].id, amountMinor: 100 }] }]]) });
    });
    const { result } = await settling({ ...saved, couponPricesStale: true });
    act(() => result.current.startTender('external'));
    cancel(result);
    expect(result.current).toMatchObject({ settleOnly: true, stage: { kind: 'tender' }, error: null, order: { couponPricesStale: true } });
  });

  it('SCP13: with a stale carried coupon it gives its own sentence, and its payment screen opens without one', async () => {
    const saved = sale(OLD, [card], (builder) => {
      const now = builder.getSnapshot();
      builder.setCoupons(['save'], { kind: 'store-priced', carried: true, basis: couponPricingBasis(now), priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: now.lineItems[0].id, amountMinor: 100 }] }]]) });
    });
    const { result, order } = await settling({ ...saved, couponPricesStale: true });
    expect(result.current.order).toMatchObject({ couponPricesStale: true, coupons: [{ carried: true }] });
    visitPayments(result); // opens with no error
    act(() => result.current.startTender('external'));
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
    expect(result.current.error).toBe(SALE_SETTLE_ONLY);
    act(() => result.current.setTender({ method: 'external', amountMinor: 500 }));
    expect(result.current.error).toBe(SALE_SETTLE_ONLY);
    expectOwn(result, order);
  });

  it('STL row 8: taken cash beside it can be voided, and the figures stay', async () => {
    const { result, order } = await settling(sale(OLD, [cash, card], withCoupon));
    act(() => { expect(result.current.voidTender(order.payments[0].id)).toBe(true); });
    expectOwn(result, order);
    cancel(result);
    expectOwn(result, order);
  });

  it.each([['unchanged', OLD], ['changed without moving the figures', store({ rate: 25 })]] as const)('STL row 9: settings %s, an ordinary resume', async (_name, settings) => {
    const order = sale(OLD);
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = open(settings);
    expect(await resume(result, order.id)).toBeNull();
    expect(result.current).toMatchObject({ settleOnly: false, error: null, order: { totalMinor: 3570, taxMinor: 570 } });
    cancel(result);
    act(() => { expect(result.current.setQuantity(result.current.order.lineItems[0].id, 3)).toBeNull(); });
  });

  it('STL row 10: only taken money is refused as before', async () => {
    await refused(sale(OLD, [cash]), NEW, PARKED_SALE_SETTINGS_CHANGED);
    expect(PARKED_SALE_SETTINGS_CHANGED).toMatch(/when it was parked, or a manager can discard it\.$/);
  });

  it.each([['total', { totalMinor: 3571 }], ['tax', { taxMinor: 571 }]])('STL row 11: a parked %s that cannot be rebuilt is refused and logged', async (_name, wrong) => {
    const order = { ...sale(OLD), ...wrong };
    await refused(order, NEW, PARKED_PENDING_SETTINGS_CHANGED);
    expect(errors).toHaveLength(1);
    expect(errors[0].data).toMatchObject({ draftId: order.id });
  });

  /** Stores the order that finished `order` elsewhere, holding `payments`. */
  async function finishElsewhere(order: Order, payments: readonly Payment[]) {
    const paid = finalizeOrder(sale(OLD, [{ ...cash, amountMinor: 3570 }]), { capabilities: { orderCreate: 12 }, registerId: 'register-1' });
    await db.pos_orders.insert({ ...paid, id: uuidv7(), saleId: order.id, commandId: uuidv7(), payments } as PosOrder);
  }
  const reopened = { ...cash, reopened: true } as const;
  it('SW7: money from before reopening needs no approval to discard the refused draft', async () => {
    const order = sale(OLD, [{ ...reopened, sessionId: 's1' }]);
    await refused(order, NEW, PARKED_SALE_SETTINGS_CHANGED_DISCARD);
    expect(draftNeedsDiscardApproval((await draft(order.id))!.data)).toBe(false);
  });

  it.each([['moved', undefined], ['do not add up', withCoupon], ['cannot be rebuilt', withCoupon]] as const)('STL row 12: finished elsewhere with every payment is cleared, figures that %s', async (name, change) => {
    const parked = sale(OLD, [reopened, manual], change), order = name === 'cannot be rebuilt' ? { ...parked, taxMinor: parked.taxMinor + 1 } : parked;
    if (change) throwsToday(order, GROSS);
    await finishElsewhere(order, order.payments);
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = open(GROSS);
    expect(await resume(result, order.id)).toBe(SALE_FINISHED_ELSEWHERE);
    expect(result.current.settleOnly).toBe(false);
    expect(await draft(order.id)).toBeUndefined();
  });
  it('SW6 STL row 13: finished elsewhere without this payment opens settle only and says so, not the settle-only sentence', async () => {
    const order = sale(OLD, [reopened, manual]);
    await finishElsewhere(order, [order.payments[0]]);
    const { result } = await settling(order, NEW, {}, SALE_FINISHED_ELSEWHERE_IN_MOTION);
    act(() => result.current.setNote('x'));
    expect(result.current.error).toBe(SALE_SETTLE_ONLY);
    for (const _again of [1, 2]) {
      await act(() => result.current.complete());
      expect(result.current).toMatchObject({ finishedElsewhere: SALE_FINISHED_ELSEWHERE_IN_MOTION, error: SALE_FINISHED_ELSEWHERE_IN_MOTION, stage: { kind: 'cart' } });
      act(() => result.current.setNote('x'));
    }
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 100 })).toBeNull(); });
    expect(result.current.error).toBe(SALE_FINISHED_ELSEWHERE_IN_MOTION);
    cancel(result);
    await act(() => result.current.complete()); // the other order holds all that is left, so the copy goes
    expect(result.current).toMatchObject({ settleOnly: false, order: { lineItems: [], payments: [] } });
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('STL row 13b: an ordinary sale that another order finishes after it was opened is cleared at Complete, once its own payment is voided', async () => {
    const { result, order } = await settling(sale(OLD, [card]));
    cancel(result);
    await finishElsewhere(order, [{ ...cash, id: uuidv7(), amountMinor: 3570 }]);
    await act(() => result.current.complete());
    expect(result.current).toMatchObject({ settleOnly: false, error: SALE_FINISHED_ELSEWHERE, order: { lineItems: [], payments: [] } });
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });
  it.each([['declined', 'failed'], ['cancelled', 'voided'], ['voided at the till', 'voided']] as const)('STL row 14: the payment %s: the figures stay to the cent, still settle only', async (how, status) => {
    const { result, order } = await settling(sale(OLD, [card], withCoupon));
    if (how === 'voided at the till') cancel(result); else await check(result, how);
    expect(result.current.order.payments[0].status).toBe(status);
    expectOwn(result, order);
    await act(() => result.current.complete());
    expect(result.current).toMatchObject({ error: SALE_SETTLE_ONLY_PARK, stage: { kind: 'cart' } });
  });

  it('STL row 15: once the payment is gone, park and resume give the ordinary sale of today, as if it never had one', async () => {
    const today: Options = { currentPrice: () => 1100 };
    const { result, order } = await settling(sale(OLD, [card], withCoupon), NEW, today);
    cancel(result);
    expect(await park(result)).toBeNull();
    expect(await resume(result, order.id)).toBeNull();
    const after = own(result.current.order), message = result.current.error;
    expect(result.current.settleOnly).toBe(false);
    cleanup();
    const plain = { ...order, id: 'plain', payments: [] };
    await writeOrderDraft(db.pos_drafts, plain);
    const other = open(NEW, today).result;
    expect(await resume(other, 'plain')).toBeNull();
    expect(after).toEqual(own(other.current.order));
    expect(message).toBe(other.current.error);
    expect(message).toMatch(/Prices changed .*Coupon save was removed/);
    expect(after.lineItems[0]).toMatchObject({ unitPriceMinor: 1100, taxLines: [{ ratePpm: 250_000 }] });
  });

  it('STL row 16: once the payment is gone, the parked sale can be discarded without a manager', async () => {
    const { result, order } = await settling(sale(OLD));
    cancel(result);
    expect(await park(result)).toBeNull();
    await discard(order.id);
    expect(await draft(order.id)).toBeUndefined();
  });

  it('SW8 STL row 17: with taken cash left, the sale is refused again and its discard needs approval', async () => {
    const { result, order } = await settling(sale(OLD, [{ ...cash, sessionId: 's1' }, card]));
    cancel(result);
    expect(await park(result)).toBeNull();
    expect(await resume(result, order.id)).toBe(PARKED_SALE_SETTINGS_CHANGED);
    await expect(discard(order.id)).rejects.toThrow(/needs a manager approval/);
  });

  it('SW3 STL row 18: a payment found captured is taken at the time of the check in the open session, and nothing completes', async () => {
    const options: Options = { session, autosave: false };
    const pending = sale(OLD, [{ ...card, takenAt: undefined, amountMinor: 3570 }]);
    const { result, order } = await settling({ ...pending, payments: [{ ...pending.payments[0], id: uuidv7() }] }, NEW, options);
    const from = new Date().toISOString();
    expect(await check(result, 'captured')).toMatchObject({ outcome: 'captured' });
    const [taken] = result.current.order.payments;
    expect(taken).toMatchObject({ status: 'captured', sessionId: 's1' });
    expect(taken.takenAt! >= from).toBe(true);
    expectOwn(result, order);
    await act(() => result.current.complete());
    expect(result.current).toMatchObject({ error: SALE_SETTLE_ONLY_PARK, stage: { kind: 'cart' } });
    expect(await db.pos_orders.find().exec()).toEqual([]);
    expect(await park(result)).toBeNull();
    expect(await resume(result, order.id)).toBe(PARKED_SALE_SETTINGS_CHANGED);
    cleanup();
    const back = open(OLD, options).result;
    expect(await resume(back, order.id)).toBeNull();
    await act(() => back.current.complete());
    expect(back.current).toMatchObject({ settleOnly: false, error: null, stage: { kind: 'receipt' } });
  });

  it('STL row 19: parked with the payment still pending, it opens settle only again; a new sale in between is an ordinary one', async () => {
    const { result, order } = await settling(sale(OLD, [card], withCoupon));
    expect(await park(result)).toBeNull();
    expect(result.current.settleOnly).toBe(false);
    act(() => { expect(result.current.addCustomLine({ name: 'Mug', priceMinor: 300 })).toHaveProperty('id'); });
    act(() => { result.current.remove(result.current.order.lineItems[0].id); });
    expect(await resume(result, order.id)).toBeNull();
    expectOwn(result, order);
    expect(result.current.error).toBe(SALE_SETTLE_ONLY);
  });

  it('STL row 20: parked with the payment still pending, the settings of then make it an ordinary sale', async () => {
    const { result, order } = await settling(sale(OLD));
    expect(await park(result)).toBeNull();
    cleanup();
    const back = open(OLD).result;
    expect(await resume(back, order.id)).toBeNull();
    expect(back.current).toMatchObject({ settleOnly: false, error: null, order: { totalMinor: 3570 } });
    cancel(back);
    act(() => { expect(back.current.addCustomLine({ name: 'Mug', priceMinor: 300 })).toHaveProperty('id'); });
    act(() => back.current.startTender('cash'));
    act(() => { back.current.addTender({ method: 'cash', amountMinor: back.current.order.balanceDueMinor }); });
    await act(() => back.current.complete());
    expect(back.current).toMatchObject({ error: null, stage: { kind: 'receipt' } });
  });

  it('STL row 21: the screen mounted again with a live draft restores it settle only by itself', async () => {
    const order = sale(OLD, [{ ...manual, sessionId: 's1' }], withCoupon);
    await writeOrderDraft(db.pos_drafts, order, undefined, { live: { sessionId: 's1', registerId: 'register-1', at } });
    for (const _mount of [1, 2]) { // the second time from the draft the open sale saved by itself
      const { result, unmount } = open(NEW, { session });
      await waitFor(() => expect(result.current.restored).not.toBeNull());
      expectOwn(result, order);
      expect(result.current.error).toBe(SALE_SETTLE_ONLY);
      await waitFor(async () => expect(await draft(order.id)).toBeDefined());
      unmount();
    }
  });
  it('STL row 21: a reader payment that goes to the parked list is resumed settle only by hand', async () => {
    const order = sale(OLD, [{ ...card, sessionId: 's1', partial: { chargedMinor: 1400, status: 'captured', providerRefs: { paymentIntentId: 'pi_1' } } }], withCoupon);
    await writeOrderDraft(db.pos_drafts, order, undefined, { live: { sessionId: 's1', registerId: 'register-1', at } });
    const { result } = open(NEW, { session });
    await waitFor(() => expect(result.current.demoted).not.toBeNull());
    expect(result.current.settleOnly).toBe(false);
    expect(await resume(result, order.id)).toBeNull();
    expectOwn(result, order);
    expect(result.current.error).toBe(SALE_SETTLE_ONLY);
  });

  it('STL row 22: a line the store no longer had keeps its mark when the store has it again, and stays on the sale', async () => {
    const order = sale(OLD, [reopened, manual]);
    const { result, rerender, order: parked } = await settling({ ...order, reopenedFor: 'unknown_variant', lineItems: order.lineItems.map((line) => ({ ...line, unavailable: true as const })) });
    rerender({ variantGone: () => false });
    await pause();
    expect(result.current.order.lineItems[0].unavailable).toBe(true);
    cancel(result);
    act(() => result.current.remove(order.lineItems[0].id));
    expect(result.current.error).toBe(SALE_SETTLE_ONLY_PARK);
    expectOwn(result, parked);
  });
  it('STL row 22: nothing the till reads while it is open moves it', async () => {
    const price = vi.fn(async () => ({ priced: new Map() }));
    const { result, rerender, order } = await settling(sale(OLD, [card], (builder) => { builder.setCustomer({ id: '7', name: 'Ada', email: 'ada@store.test' }); withCoupon(builder); }));
    const still = async (options: Options) => { rerender(options); await pause(); expectOwn(result, order); };
    const change: Options = { discountCodes: createStorePricedDiscountCodes({ price }), taxContextFor: saleTaxContexts(store({ rate: 25 }), {}), currentPrice: () => 1100 };
    await still(change);
    cancel(result);
    await still({ ...change, taxContextFor: saleTaxContexts(store({ rate: 30 }), {}) });
    visitPayments(result); // Back re-taxes an ordinary sale for its customer
    await still({ variantGone: () => true });
    expect(price).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });

  it.each([['exempt', exempt()], ['price-mode', withCoupon]] as const)('STL shown figures: the receipt and the customer display of an %s sale have the parked ones', async (_name, change) => {
    const { result, order } = await settling(sale(OLD, [card], change));
    const config = { storeName: 'Corner Shop' }, link = { showCart: vi.fn(), showPayment: vi.fn(), close: vi.fn() };
    const receipt = buildReceiptData(result.current.order as never, config);
    expect(receipt).toEqual(buildReceiptData(JSON.parse(JSON.stringify(order)), config));
    expect(receipt).toMatchObject({ totals: { totalMinor: order.totalMinor } });
    renderHook(() => useSaleDisplay(link, { order: result.current.order, stage: { kind: 'cart' } }, { receipt: config }));
    await waitFor(() => expect(link.showPayment).toHaveBeenCalled()); // the pending payment; the display's receipt lists only what is taken
    expect(link.showPayment.mock.lastCall![0]).toEqual(buildReceiptData({ ...JSON.parse(JSON.stringify(order)), payments: [] }, config));
  });

  const entry = catalogueEntries([{ id: 10, name: 'Shirt', price: '10.00' }], traits, { currency: 'EUR' })[0];
  type Call = (sale: Sale['current'], order: Order) => unknown;
  /** Payments, leaving the sale, and reads: today's rules. */
  const ALLOWED = ['settleEnteredPayment', 'startTender', 'cancelTender', 'settleTerminalLeg', 'voidTender', 'removeTender', 'releaseUncheckedLeg', 'releaseUncheckableLeg', 'cancelReopenedHold', 'releaseReopenedHold', 'markPartialTender', 'tenderPartial', 'resolvePartialTender',
    'resolvePartialLeg', 'setTenderStatus', 'setTenderIntent', 'barTenderCapture', 'noteTenderTaken', 'park', 'resume', 'openStoreOrder', 'newSale', 'closeSale', 'switchSale', 'continueSale', 'discardPayBack', 'discardAndPayBack', 'dismissRestored', 'dismissDemoted', 'dismissDiscountsRemoved',
    'isEarlierCash', 'voidEarlierCash', 'removal', 'cashRoundingParts', 'voidRefusal', 'restartRelease', 'restartAmountChange', 'tenderHeld', 'tenderAmount', 'registerView', 'holdsStoreOrder', 'readerPaymentTaken'];
  it.each([['SW1', 'pending', SALE_SETTLE_ONLY], ['SW2', 'cancelled', SALE_SETTLE_ONLY_PARK]] as const)('%s STL every way to change the sale is refused, payment %s', async (_row, state, SAID) => {
    /** Each entry that would change the sale: its call and the refusal in its own shape. */
    const REFUSED: Record<string, readonly [Call, unknown]> = {
      add: [(s) => s.add(entry, traits), SAID], setQuantity: [(s, o) => s.setQuantity(o.lineItems[0].id, 3), SAID], splitLine: [(s, o) => s.splitLine(o.lineItems[0].id), SAID],
      addFee: [(s) => s.addFee({ name: 'f', amountMinor: 1 }), SAID], updateFee: [(s, o) => s.updateFee(o.fees![0].id, { amountMinor: 1 }), SAID], removeFee: [(s, o) => s.removeFee(o.fees![0].id), SAID],
      addShipping: [(s) => s.addShipping({ name: 's', amountMinor: 1 }), SAID], updateShipping: [(s) => s.updateShipping('x', { amountMinor: 1 }), SAID], removeShipping: [(s) => s.removeShipping('x'), SAID],
      addCustomLine: [(s) => s.addCustomLine({ name: 'c', priceMinor: 1 }), SAID], setUnitPrice: [(s, o) => s.setUnitPrice(o.lineItems[0].id, 1), SAID], updateLine: [(s, o) => s.updateLine(o.lineItems[0].id, { name: 'c' }), SAID],
      remove: [(s, o) => s.remove(o.lineItems[0].id), undefined], restore: [(s, o) => s.restore(s.removal('line', o.lineItems[0].id)!), SAID],
      applyDiscount: [(s) => s.applyDiscount(null, { type: 'percentage', value: 10 }), SAID], removeDiscount: [(s, o) => s.removeDiscount(o.discounts[0].id), undefined],
      applyCoupon: [(s) => s.applyCoupon('other'), SAID], applyCouponDetailed: [(s) => s.applyCouponDetailed('other'), { refusal: SAID }], removeCoupon: [(s) => s.removeCoupon('save'), SAID], repriceCoupons: [(s) => s.repriceCoupons(), SAID],
      setNote: [(s) => s.setNote('n'), undefined], setCustomer: [(s) => s.setCustomer({ id: '8', name: 'Bo' }), undefined], setAddresses: [(s) => s.setAddresses({ city: 'Bonn' }, undefined), false], setTaxIds: [(s) => s.setTaxIds([]), false],
      setTaxExempt: [(s) => s.setTaxExempt(true), false], setTaxExemptReason: [(s) => s.setTaxExemptReason(null), false], setMeta: [(s) => s.setMeta('k', 'v'), false],
      setTender: [(s) => s.setTender({ method: 'cash', amountMinor: 100 }), undefined], addTender: [(s) => s.addTender({ method: 'cash', amountMinor: 100 }), null],
      collectTerminalLeg: [(s) => s.collectTerminalLeg({ method, driver: reader, amountMinor: 100, transport: 'network' }), expect.objectContaining({ outcome: 'refused', legId: null })],
      complete: [(s) => s.complete(), undefined],
    };
    const { result } = await settling(sale(OLD, [card], (builder) => { builder.applyOrderDiscount({ type: 'percentage', value: 5 }); withCoupon(builder); }), NEW, { capabilities: exemptable });
    if (state === 'cancelled') cancel(result);
    const keys = Object.entries(result.current).filter(([, value]) => typeof value === 'function').map(([key]) => key);
    expect(keys.filter((key) => !(key in REFUSED) && !ALLOWED.includes(key)), 'in neither list').toEqual([]);
    expect(Object.keys(REFUSED).filter((key) => !keys.includes(key)), 'gone').toEqual([]);
    const rows = async () => (await db.pos_drafts.find().exec()).map((doc: { toJSON: () => unknown }) => doc.toJSON());
    await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 100); })); // the change before is on disk
    const upsert = vi.spyOn(db.pos_drafts, 'upsert'), before = JSON.stringify(result.current.order), drafts = await rows();
    expect(drafts).toHaveLength(1);
    for (const [key, [call, expected]] of Object.entries(REFUSED)) {
      act(() => result.current.setTender(null)); // clears the error, so each entry has to set it
      expect(result.current.error, key).toBeNull();
      let got: unknown;
      await act(async () => { got = await call(result.current, result.current.order); });
      expect(got, key).toEqual(expected);
      expect(result.current.error, key).toBe(SAID);
      expect(JSON.stringify(result.current.order), key).toBe(before);
      expect(result.current, key).toMatchObject({ settleOnly: true, stage: { kind: 'cart' } });
    }
    expect(upsert).not.toHaveBeenCalled();
    expect(await rows()).toEqual(drafts);
    expect(reader.collect).not.toHaveBeenCalled();
    expect(await db.pos_orders.find().exec()).toEqual([]);
  });
});
