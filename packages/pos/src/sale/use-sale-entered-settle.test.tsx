import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { posOrderCollection } from '../pos-order';
import { registerSessionCreator } from '../register/schemas';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { paymentMethodOf } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { couponPricingBasis, type Order } from '../order';
import type { EnteredPayment } from '../order/order-drafts';
import type { PaymentDriver } from '../payment-driver';
import { closingByRegister } from '../register/closing';
import { catalogueEntries } from './catalogue';
import { enteredMoreThanDue, enteredNotCompleted } from './index';
import { COUPONS_REPRICING, NOTHING_DUE, REGISTER_CLOSING, SALE_FINISHED, SALE_SAVING, SALE_SETTLE_ONLY, TAX_EXEMPT_REASON_REQUIRED, useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const at = '2026-12-23T10:00:00.000Z', registerId = 'register-1', sessionId = 's1';
const capabilities = { orderCreate: 12, coupons: true, taxExempt: true, cashRounding: true } as const;
const note = { paymentId: 'entry', registerId, method: 'external', amountMinor: 1000, at } as const;
type Options = Partial<Parameters<typeof useSale>[1]>;
let db: RxDatabase;
beforeEach(async () => {
  db = await createRxDatabase({ name: `entered${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

function renderSale(options: Options = {}, settings = pricing) {
  return renderHook(() => useSale(settings, { registerId, cashierRef: 'cashier@store.test', capabilities,
    session: { id: sessionId, sessions: db.register_sessions }, drafts: db.pos_drafts, orders: db.pos_orders,
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); }, ...options,
  }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
}
const data = async (id: string) => JSON.parse((await db.pos_drafts.findOne(id).exec())?.toJSON().data ?? 'null');
function cart(price = 1000) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: price, currency: 'EUR' } });
  return builder;
}
const method = { ...paymentMethodOf('external'), capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
const driver = { provider: 'stripe_terminal', capabilities: { discovery: 'harness', cancel: 'app', refund: false }, availability: () => ({ available: true }),
  status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} },
  collect: vi.fn<PaymentDriver['collect']>(), settle: vi.fn<NonNullable<PaymentDriver['settle']>>() } satisfies PaymentDriver;
const SAID = enteredNotCompleted('€10.00');
const pending = { method: 'external', captureMode: 'server', status: 'pending', paymentIntentId: 'pi_1', amountMinor: 500 } as const;
const entry = catalogueEntries([{ id: 10, name: 'Shirt', price: '10.00' }], traits, { currency: 'EUR' })[0];
type Call = (sale: ReturnType<typeof useSale>, order: Order) => unknown;
async function open(order = cart().getSnapshot(), enteredPayment: EnteredPayment = note, options: Options = {}, settings = pricing) {
  await writeOrderDraft(db.pos_drafts, order, undefined, { enteredPayment });
  const hook = renderSale(options, settings);
  expect(await act(() => hook.result.current.resume(order.id))).toBeNull();
  expect(hook.result.current.enteredPayment).not.toBeNull();
  return hook;
}

describe('while the answer is outstanding', () => {
  it.each([0, 1000])('(C1) complete refuses with %i already paid', async amountMinor => {
    const b = cart();
    if (amountMinor) b.addPayment({ method: 'cash', amountMinor, takenAt: at });
    const { result } = await open(b.getSnapshot());
    act(() => result.current.setTender(null));
    await act(() => result.current.complete());
    expect(result.current.error).toBe(SAID);
    expect(result.current.stage.kind).toBe('cart');
    expect(await db.pos_orders.find().exec()).toEqual([]);
  });

  it('(C2) startTender does not begin, setTender(null) still works', async () => {
    const { result } = await open();
    act(() => result.current.setTender(null));
    expect(result.current.error).toBeNull();
    act(() => result.current.startTender('external'));
    expect(result.current).toMatchObject({ stage: { kind: 'cart' }, error: SAID, enteredPayment: { sentence: SAID }, order: { payments: [] } });
  });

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
    collectTerminalLeg: [(s) => s.collectTerminalLeg({ method, driver, amountMinor: 100, transport: 'network' }), expect.objectContaining({ outcome: 'refused', legId: null })],
  };
  it.each(Object.entries(REFUSED))('(C2) (C3) refuses %s without changing the order', async (_, [call, expected]) => {
    const b = cart();
    b.addFee({ name: 'Fee', amountMinor: 100 });
    b.applyOrderDiscount({ type: 'percentage', value: 5 });
    const { result } = await open(b.getSnapshot());
    act(() => result.current.setTender(null));
    expect(result.current.error).toBeNull();
    const before = result.current.order;
    let answer: unknown;
    await act(async () => { answer = await call(result.current, before); });
    expect(answer).toEqual(expected);
    expect(result.current.error).toBe(SAID);
    expect(result.current.order).toBe(before);
    expect(driver.collect).not.toHaveBeenCalled();
  });

  it('(C4) (C5) refuses new, close and discard and keeps an absent preview null', async () => {
    const { result } = await open();
    const before = result.current.order;
    act(() => { result.current.setTender(null); result.current.newSale(); });
    expect(result.current.error).toBe(SAID);
    expect(result.current.closeSale()).toBe(SAID);
    expect(result.current.discardPayBack()).toBeNull();
    expect(await act(() => result.current.discardAndPayBack())).toBe(SAID);
    expect(result.current.order).toBe(before);
  });

  it('(C5) a discard preview becomes a refusal', async () => {
    const b = cart();
    b.addPayment({ method: 'cash', amountMinor: 1000, reopened: true, takenAt: at });
    const order = b.getSnapshot();
    const { result } = await open({ ...order, reopenedFor: 'unknown_variant', lineItems: [{ ...order.lineItems[0], unavailable: true }] });
    expect(result.current.discardPayBack()).toEqual({ refusal: SAID });
    expect(await act(() => result.current.discardAndPayBack())).toBe(SAID);
    act(() => { result.current.settleEnteredPayment(false); });
    expect(result.current.discardPayBack()).toMatchObject({ totalMinor: 1000 });
  });

  it.each(['park', 'switch'])('(C6) %s saves the same entry', async action => {
    const { result } = await open();
    const { id } = result.current.order;
    expect(await act(() => action === 'park' ? result.current.park() : result.current.switchSale(null))).toBeNull();
    expect(result.current.enteredPayment).toBeNull();
    expect((await data(id)).enteredPayment).toEqual(note);
  });

  it.each(['captured', 'cancelled', 'void', 'answer'] as const)('(C7) void cash and settle an existing card with %s', async action => {
    const b = cart();
    const cash = b.addPayment({ method: 'cash', amountMinor: 200, takenAt: at }), legId = b.addPayment(pending);
    const { result } = await open(b.getSnapshot());
    act(() => { expect(result.current.voidTender(cash)).toBe(true); });
    if (action === 'void') act(() => { expect(result.current.voidTender(legId)).toBe(true); });
    else if (action === 'answer') act(() => { expect(result.current.setTenderStatus(legId, 'captured')).toBe(true); });
    else {
      driver.settle.mockResolvedValueOnce({ outcome: action, providerRefs: { paymentIntentId: 'pi_1' }, amountMinor: null, receipt: {}, transport: 'network' });
      await act(() => result.current.settleTerminalLeg({ legId, method, driver, transport: 'network' }));
      expect(driver.settle).toHaveBeenCalled();
    }
    const card = result.current.order.payments[1];
    if (action === 'cancelled') expect(['failed', 'voided']).toContain(card.status);
    else expect(card.status).toBe(action === 'void' ? 'voided' : 'captured');
    expect(result.current.enteredPayment?.sentence).toBe(SAID);
    await waitFor(async () => expect((await data(result.current.order.id)).enteredPayment).toEqual(note));
  });

  it('(C8) automatic coupon repricing runs, only a taken answer must wait', async () => {
    const b = cart();
    const lineId = b.getSnapshot().lineItems[0].id;
    b.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(b.getSnapshot()),
      priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 100 }] }]]) });
    const cash = b.addPayment({ method: 'cash', amountMinor: 200, takenAt: at });
    let finish!: () => void;
    const find = vi.fn(() => new Promise<{ found: number }>(resolve => { finish = () => resolve({ found: 1 }); }));
    const { result } = await open(b.getSnapshot(), note, { discountCodes: { supports: () => true, find, check: () => null,
      apply: builder => builder.setCoupons([], { kind: 'store-priced', basis: '', priced: new Map() }) } });
    act(() => { expect(result.current.voidTender(cash)).toBe(true); });
    await waitFor(() => expect(find).toHaveBeenCalled());
    act(() => { expect(result.current.settleEnteredPayment(true)).toBe(COUPONS_REPRICING); });
    expect(result.current.error).toBe(COUPONS_REPRICING);
    expect(result.current.enteredPayment).not.toBeNull();
    act(() => { expect(result.current.settleEnteredPayment(false)).toBeNull(); });
    expect(result.current.enteredPayment).toBeNull();
    await act(async () => finish());
  });

  it('(C9) (D9) moving has priority during park', async () => {
    const { result } = await open();
    const { id, lineItems } = result.current.order;
    await act(async () => {
      const park = result.current.park();
      expect(result.current.settleEnteredPayment(true)).toBe(SALE_SAVING);
      expect(result.current.settleEnteredPayment(false)).toBe(SALE_SAVING);
      expect(result.current.setQuantity(lineItems[0].id, 3)).toBe(SALE_SAVING);
      expect(result.current.closeSale()).toBe(SALE_SAVING);
      await result.current.complete();
      expect(await park).toBeNull();
    });
    expect((await data(id)).enteredPayment).toEqual(note);
  });

  it('(C10) register closing keeps its own refusals', async () => {
    const { result } = await open();
    closingByRegister.set(registerId, new Map([[db, Promise.resolve() as never]]));
    try {
      await act(() => result.current.complete());
      expect(result.current.error).toBe(REGISTER_CLOSING);
      expect(await act(() => result.current.park())).toBe(REGISTER_CLOSING);
      act(() => result.current.newSale());
      expect(result.current.error).toBe(SAID);
      expect(result.current.closeSale()).toBe(SAID);
    } finally { closingByRegister.delete(registerId); }
  });
});

describe('settleEnteredPayment', () => {
  it('(D1) not taken removes the saved entry and permits edits and tender', async () => {
    const { result } = await open();
    const { id, lineItems } = result.current.order;
    await waitFor(async () => expect((await data(id)).enteredPayment).toEqual(note));
    act(() => { expect(result.current.settleEnteredPayment(false)).toBeNull(); });
    expect(result.current.enteredPayment).toBeNull();
    expect(result.current.error).toBeNull();
    await waitFor(async () => expect((await data(id)).enteredPayment).toBeUndefined());
    act(() => { expect(result.current.setUnitPrice(lineItems[0].id, 900)).toBeNull(); result.current.startTender('external'); });
    expect(result.current).toMatchObject({ stage: { kind: 'tender' }, order: { payments: [{ amountMinor: 900 }] } });
  });

  it('(D2) (D7) (C9) (F9) a double confirmation records exactly one payment and completes', async () => {
    const { result } = await open(undefined, { ...note, methodId: 'voucher', reference: 'abc' });
    const before = Date.now();
    act(() => {
      expect(result.current.settleEnteredPayment(true)).toBeNull();
      expect(result.current.settleEnteredPayment(true)).toBeNull();
    });
    const { payments, balanceDueMinor } = result.current.order;
    expect(payments).toMatchObject([{ id: note.paymentId, method: 'external', methodId: 'voucher', reference: 'abc', amountMinor: 1000, sessionId }]);
    expect(Date.parse(payments[0].takenAt!)).toBeGreaterThanOrEqual(before);
    expect(balanceDueMinor).toBe(0);
    expect(result.current.enteredPayment).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.registerView().takenLegs).toEqual(payments);
    await act(() => result.current.complete());
    expect(result.current.stage.kind).toBe('receipt');
    act(() => result.current.startTender('cash'));
    expect(result.current.error).toBe(SALE_FINISHED);
  });

  it('(F10) keeps the payment id when dropping the reference', async () => {
    const { result } = await open(undefined, { ...note, reference: 'abc\0def' });
    act(() => { expect(result.current.settleEnteredPayment(true)).toBeNull(); });
    expect(result.current.order.payments).toMatchObject([{ id: note.paymentId, method: 'external', amountMinor: 1000, takenAt: expect.any(String), sessionId }]);
    expect(result.current.order.payments[0].reference).toBeUndefined();
    expect(result.current.error).toContain('NUL character');
    expect(result.current.enteredPayment).toBeNull();
  });

  it('(D3) retains both payments on a split sale', async () => {
    const b = cart();
    b.addPayment({ method: 'cash', amountMinor: 400, takenAt: at });
    const { result } = await open(b.getSnapshot(), { ...note, amountMinor: 600 });
    act(() => { expect(result.current.settleEnteredPayment(true)).toBeNull(); });
    expect(result.current.order).toMatchObject({ balanceDueMinor: 0, payments: [{ amountMinor: 400 }, { amountMinor: 600, takenAt: expect.any(String) }] });
  });

  it.each([[1000, 1000, 0], [1002, 1000, 0], [800, 800, 200]])('(D4) (F9) cash on %i applies %i with %i change', async (price, amountMinor, changeMinor) => {
    const cash = paymentMethodOf('cash');
    const { result } = await open(cart(price).getSnapshot(), { ...note, method: 'cash' },
      { paymentMethods: [{ ...cash, defaults: { ...cash.defaults, rounding: { mode: 'nearest', incrementMinor: 5 } } }] });
    act(() => { expect(result.current.settleEnteredPayment(true)).toBeNull(); });
    expect(result.current.order).toMatchObject({ balanceDueMinor: 0, totalMinor: amountMinor,
      payments: [{ id: note.paymentId, method: 'cash', tenderedMinor: 1000, amountMinor, changeMinor, takenAt: expect.any(String) }] });
    if (price === 1002) expect(result.current.order.cashRoundings).toMatchObject([{ minor: -2 }]);
  });

  it.each(['lower', 'paid', 'pending'])('(D5) no capped external payment when %s', async why => {
    const b = cart(why === 'lower' ? 800 : 1000);
    if (why === 'paid') b.addPayment({ method: 'cash', amountMinor: 1000, takenAt: at });
    if (why === 'pending') b.addPayment({ ...pending, amountMinor: 1000 });
    const { result } = await open(b.getSnapshot());
    const before = result.current.order;
    const refusal = enteredMoreThanDue('€10.00');
    expect(refusal).toBe('The payment of €10.00 is more than is due on this sale now. If it was taken, refund it where it was taken, then choose It was not taken.');
    act(() => { expect(result.current.settleEnteredPayment(true)).toBe(refusal); });
    expect(result.current.error).toBe(refusal);
    expect(result.current.order).toBe(before);
    expect(result.current.enteredPayment?.sentence).toBe(SAID);
    act(() => { expect(result.current.settleEnteredPayment(false)).toBeNull(); });
    expect(result.current.enteredPayment).toBeNull();
  });

  it.each([true, false])('(D6) returns the tender refusal and restores the entry, exempt %s', async exempt => {
    const b = cart();
    if (exempt) b.setTaxExempt(true);
    else b.addPayment({ method: 'cash', amountMinor: 1000, takenAt: at });
    const { result } = await open(b.getSnapshot(), exempt ? note : { ...note, method: 'cash' },
      { capabilities: { ...capabilities, orderCreate: 13, taxExemptReason: 'required' } });
    const before = result.current.order, reason = exempt ? TAX_EXEMPT_REASON_REQUIRED : NOTHING_DUE;
    act(() => { expect(result.current.settleEnteredPayment(true)).toBe(reason); });
    expect(result.current.error).toBe(reason);
    expect(result.current.order).toBe(before);
    expect(result.current.enteredPayment).not.toBeNull();
    act(() => { expect(result.current.settleEnteredPayment(false)).toBeNull(); });
    expect(result.current.enteredPayment).toBeNull();
  });

  it('(D8) no entry changes nothing', () => {
    const { result } = renderSale();
    const before = result.current;
    act(() => {
      expect(result.current.settleEnteredPayment(true)).toBeNull();
      expect(result.current.settleEnteredPayment(false)).toBeNull();
    });
    expect(result.current).toBe(before);
  });

  it('(D10) restarts with a taken payment and no entry', async () => {
    const { result, unmount } = await open();
    act(() => { expect(result.current.settleEnteredPayment(true)).toBeNull(); });
    const { id, payments } = result.current.order;
    await waitFor(async () => expect((await data(id)).payments).toEqual(payments));
    expect((await data(id)).enteredPayment).toBeUndefined();
    unmount();
    const next = renderSale().result;
    await waitFor(() => expect(next.current.restored).not.toBeNull());
    expect(next.current.order.payments).toEqual(payments);
    expect(next.current.enteredPayment).toBeNull();
  });

  it('(D11) (C2) (C9) settle-only can open tender, park and deny the entry', async () => {
    const net = { ...pricing, taxRatesPpm: { default: 190000 } };
    const b = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(net)) });
    b.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
    b.addFee({ name: 'Fee', amountMinor: 1000, taxStatus: 'taxable' });
    b.addPayment(pending);
    const { result } = await open(b.getSnapshot(), note, {}, { ...net, pricesIncludeTax: true });
    const { id } = result.current.order;
    expect(result.current.settleOnly).toBe(true);
    act(() => result.current.startTender('external'));
    expect(result.current.stage.kind).toBe('tender');
    expect(result.current.order.payments).toHaveLength(1);
    act(() => result.current.cancelTender());
    act(() => { expect(result.current.settleEnteredPayment(true)).toBe(SALE_SETTLE_ONLY); });
    expect(result.current.error).toBe(SALE_SETTLE_ONLY);
    await act(() => result.current.complete());
    expect(result.current.error).toBe(SALE_SETTLE_ONLY);
    expect(await act(() => result.current.park())).toBeNull();
    expect((await data(id)).enteredPayment).toEqual(note);
    expect(await act(() => result.current.resume(id))).toBeNull();
    expect(result.current.enteredPayment?.sentence).toBe(SAID);
    act(() => { expect(result.current.settleEnteredPayment(false)).toBeNull(); });
    expect(result.current.enteredPayment).toBeNull();
    expect(result.current.settleOnly).toBe(true);
  });
});
