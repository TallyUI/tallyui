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
import { firstValueFrom } from 'rxjs';
import { paymentMethodOf } from '@tallyui/core';
import * as orders from '../order';
import { couponPricingBasis, parkedOrderSummaries$, type OrderBuilder, type Payment } from '../order';
import type { PaymentDriver } from '../payment-driver';
import { COUPONS_UNSUPPORTED } from './discount-codes';
import { paymentMadeFrom } from './mounted-sales';
import { enteredNotCompleted, PARKED_SALE_SETTINGS_CHANGED, parkedTotalChanged, useSale } from './index';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const at = '2026-12-23T10:00:00.000Z', registerId = 'register-1', sessionId = 's1';
const capabilities = { orderCreate: 12, coupons: true, taxExempt: true, cashRounding: true } as const;
const note = { paymentId: 'entry', registerId: 'register-2', method: 'external', amountMinor: 1000, at } as const;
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
const summaries = () => firstValueFrom(parkedOrderSummaries$(db.pos_drafts));
const sentence = enteredNotCompleted('€10.00');
function line(priceMinor = 1000, options: Options = {}) {
  const hook = renderSale(options);
  act(() => { hook.result.current.addCustomLine({ name: 'Item', priceMinor, taxStatus: 'none' }); });
  return hook;
}
function coupon(builder: OrderBuilder) {
  const order = builder.getSnapshot();
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(order),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: order.lineItems[0].id, amountMinor: 100 }] }]]) });
}
const codes = { supports: () => true, find: async () => ({ found: 1 }), check: () => null, apply: coupon };

describe('saving a pre-filled tender', () => {
  it.each([true, false])('(A1) (A3) (A14) (H1) saves only the entry with its register without re-rendering, orders %s', async withOrders => {
    const { result } = line(1000, withOrders ? {} : { orders: undefined });
    const tender = { method: 'external', methodId: 'voucher', amountMinor: 1000, reference: 'abc' } as const;
    act(() => result.current.setTender(tender));
    const live = result.current, { id, payments } = live.order;
    await waitFor(async () => expect(await data(id)).toMatchObject({ payments: [], paidMinor: 0, balanceDueMinor: 1000,
      live: { sessionId }, enteredPayment: { ...tender, paymentId: payments[0].id, registerId, at: expect.any(String) } }));
    expect(result.current).toBe(live);
    expect(result.current.order).toBe(live.order);
    expect(live.enteredPayment).toBeNull();
    expect(live.order.paidMinor).toBe(1000);
    const saved = await data(id);
    act(() => result.current.setNote('repeat'));
    await waitFor(async () => expect(await data(id)).toMatchObject({ note: 'repeat', enteredPayment: saved.enteredPayment }));
  });

  it('(A2) (B3) retains the cash and warns only about the remainder', async () => {
    const { result, unmount } = line();
    act(() => {
      result.current.addTender({ method: 'cash', amountMinor: 400 });
      result.current.startTender('external');
    });
    const { id, payments } = result.current.order;
    await waitFor(async () => expect(await data(id)).toMatchObject({ paidMinor: 400, balanceDueMinor: 600, payments: [payments[0]],
      enteredPayment: { paymentId: payments[1].id, amountMinor: 600 } }));
    unmount();
    const next = renderSale().result;
    await waitFor(() => expect(next.current.restored).not.toBeNull());
    expect(next.current.order).toMatchObject({ payments: [payments[0]], balanceDueMinor: 600 });
    expect(next.current.error).toBe(enteredNotCompleted('€6.00'));
    act(() => next.current.setTender(null));
    expect(next.current.order.payments).toHaveLength(1);
  });

  it.each([
    ['G9', true, PARKED_SALE_SETTINGS_CHANGED],
    ['G10', false, 'That parked sale is in another currency'],
  ] as const)('(%s) approval discards a sale that cannot reopen under changed settings', async (_, paid, refusal) => {
    const net = { ...pricing, taxRatesPpm: { default: 250000 } };
    const first = renderSale({}, net);
    const { id } = first.result.current.order;
    act(() => {
      first.result.current.addCustomLine({ name: 'Item', priceMinor: 500, taxStatus: 'none' });
      first.result.current.addFee({ name: 'Fee', amountMinor: 400, taxStatus: 'taxable' });
      if (paid) first.result.current.addTender({ method: 'cash', amountMinor: 400 });
      first.result.current.setTender({ method: 'external', amountMinor: paid ? 600 : 1000 });
    });
    expect(await act(() => first.result.current.park())).toBeNull();
    first.unmount();
    expect(await data(id)).toMatchObject({ totalMinor: 1000, payments: paid ? [{ method: 'cash', amountMinor: 400 }] : [],
      enteredPayment: { registerId, method: 'external', amountMinor: paid ? 600 : 1000 } });
    const changed = paid ? { ...net, pricesIncludeTax: true } : { ...net, currency: 'USD' };
    const next = renderSale({}, changed);
    const { result } = renderHook(() => orders.useParkedSales(db.pos_drafts));
    expect(await act(() => next.result.current.resume(id))).toBe(refusal);
    await expect(result.current.discard(id)).rejects.toThrow(orders.PARKED_PAYMENT_ENTERED);
    await act(() => result.current.discardWithApproval(id, { sessionId, approvedBy: 'manager' }));
    expect(await act(() => next.result.current.resume(id))).toBe(orders.PARKED_SALE_DISCARDED);
    next.unmount();
    const restart = renderSale({}, changed);
    await act(async () => { expect(await summaries()).toEqual([]); });
    expect(restart.result.current).toMatchObject({ restored: null, demoted: [], enteredPayment: null, order: { lineItems: [], payments: [] } });
    expect(restart.result.current.order.id).not.toBe(id);
  });

  it('(A4) saves an entered payment without a session as an open copy (#2898)', async () => {
    const { result } = line(1000, { session: undefined });
    expect(await db.pos_drafts.find().exec()).toEqual([]);
    await act(async () => result.current.startTender('external'));
    const saved = await data(result.current.order.id);
    expect(saved).toMatchObject({ open: { at: expect.any(String) }, enteredPayment: { method: 'external' }, payments: [] });
    expect(saved).not.toHaveProperty('live');
  });

  it.each([['A5', 1002, 1000], ['A6', 800, 1000], ['A7', 1000, 0]] as const)('(%s) unpaid cash on %i, entered %i', async (_, total, amountMinor) => {
    const cash = paymentMethodOf('cash');
    const { result } = line(total, { paymentMethods: [{ ...cash, defaults: { ...cash.defaults, rounding: { mode: 'nearest', incrementMinor: 5 } } }] });
    await act(async () => result.current.setTender({ method: 'cash', amountMinor }));
    const saved = await data(result.current.order.id);
    expect(saved).toMatchObject({ totalMinor: total, balanceDueMinor: total, paidMinor: 0, changeDueMinor: 0, payments: [] });
    expect(saved.cashRoundings).toBeUndefined();
    expect(saved.cashRoundingParts).toBeUndefined();
    if (amountMinor) expect(saved.enteredPayment).toMatchObject({ method: 'cash', amountMinor });
    else expect(saved.enteredPayment).toBeUndefined();
  });

  const held: [string, Omit<Payment, 'id'>][] = [
    ['untimed', { method: 'cash', amountMinor: 1000 }], ['taken', { method: 'cash', amountMinor: 1000, takenAt: at }],
    ['reopened', { method: 'cash', amountMinor: 1000, reopened: true }], ['counted', { method: 'cash', amountMinor: 1000 }],
    ['locked', { method: 'cash', amountMinor: 1000, locked: true }], ['pending', { method: 'external', amountMinor: 1000, status: 'pending' }],
    ['partial', { method: 'external', amountMinor: 1000, status: 'pending', partial: { status: 'captured', chargedMinor: 500, providerRefs: {} } }],
  ];
  it.each(held)('(A8) (B7) a %s payment remains a payment', async (kind, leg) => {
    const b = cart(), paymentId = b.addPayment(leg), order = b.getSnapshot();
    const afterClose = { sessionId, createdAt: at, payments: [{ id: paymentId, method: 'cash', amountMinor: 1000 }], taxMinor: 0, fees: [], shipping: [] };
    await writeOrderDraft(db.pos_drafts, kind === 'counted' ? { ...order, afterClose } : order);
    const { result } = renderSale();
    expect(await act(() => result.current.resume(order.id))).toBeNull();
    expect(result.current.enteredPayment).toBeNull();
    expect(result.current.error).toBeNull();
    expect(await act(() => result.current.park())).toBeNull();
    const saved = await data(order.id);
    expect(saved.payments).toMatchObject([{ ...leg, id: paymentId }]);
    expect(saved.enteredPayment).toBeUndefined();
  });

  it.each(['park', 'switch'] as const)('(A9) (A10) (B2) %s from cart and open the copy', async action => {
    const { result } = line();
    const { id } = result.current.order;
    act(() => result.current.setTender({ method: 'external', amountMinor: 1000 }));
    expect(await act(() => action === 'park' ? result.current.park() : result.current.switchSale(null))).toBeNull();
    expect(await summaries()).toMatchObject([{ id, paidMinor: 0, balanceDueMinor: 1000 }]);
    expect(await data(id)).toMatchObject({ payments: [], enteredPayment: { amountMinor: 1000 } });
    expect(await act(() => action === 'park' ? result.current.resume(id) : result.current.switchSale(id))).toBeNull();
    expect(result.current).toMatchObject({ stage: { kind: 'cart' }, restored: null, error: sentence, enteredPayment: { sentence },
      order: { id, payments: [], balanceDueMinor: 1000 } });
  });

  it('(A11) beforeCollect saves the pending leg and the entry before asking the reader', async () => {
    const { result } = line();
    const { id } = result.current.order;
    let before;
    driver.collect.mockImplementationOnce(async () => {
      before = await data(id);
      return { outcome: 'cancelled', amountMinor: null, providerRefs: {}, receipt: {}, transport: 'network' };
    });
    await act(async () => {
      result.current.setTender({ method: 'external', amountMinor: 500 });
      await result.current.collectTerminalLeg({ driver, method, amountMinor: 500, transport: 'network' });
    });
    expect(before).toMatchObject({ payments: [{ status: 'pending', amountMinor: 500 }], enteredPayment: { amountMinor: 500 } });
    act(() => { result.current.addTender({ method: 'external', status: 'pending', amountMinor: 500 }); });
    await waitFor(async () => {
      const saved = await data(id);
      expect(saved.payments.filter((p: Payment) => p.status === 'pending')).toMatchObject([{ amountMinor: 500 }]);
      expect(saved.enteredPayment).toMatchObject({ amountMinor: 500 });
    });
  });

  it.each(['cancel', 'cash'])('(A12) %s drops the pre-fill on the next save', async action => {
    const { result } = line();
    const { id } = result.current.order;
    act(() => result.current.startTender('external'));
    await waitFor(async () => expect((await data(id)).enteredPayment).toBeDefined());
    act(() => action === 'cash' ? result.current.startTender('cash') : result.current.cancelTender());
    await waitFor(async () => expect((await data(id)).enteredPayment).toBeUndefined());
    expect((await data(id)).payments).toEqual([]);
  });

  it.each(['exempt', 'coupon'])('(A13) %s uses the builder snapshot without the leg', async kind => {
    const factory = vi.spyOn(orders, 'createOrderBuilder');
    const { result } = line(1000, { discountCodes: codes });
    const builder = factory.mock.results.at(-1)!.value as OrderBuilder;
    if (kind === 'exempt') act(() => { expect(result.current.setTaxExempt(true)).toBe(true); });
    else expect(await act(() => result.current.applyCoupon('save'))).toBeNull();
    act(() => result.current.startTender('external'));
    const { id, payments } = result.current.order;
    const expected = builder.snapshotWithout([payments[0].id]).order;
    await waitFor(async () => expect((await data(id)).enteredPayment).toBeDefined());
    const { enteredPayment, live, ...order } = await data(id);
    expect(enteredPayment.amountMinor).toBe(expected.totalMinor);
    expect(live.sessionId).toBe(sessionId);
    // `updatedAt` is the clock of each build; an exempt sale's second copy has its own.
    const still = (o: Record<string, unknown> & { exemptedFrom?: object }) => ({ ...o, updatedAt: null, ...(o.exemptedFrom && { exemptedFrom: { ...o.exemptedFrom, updatedAt: null } }) });
    expect(still(order)).toEqual(still(JSON.parse(JSON.stringify(expected))));
  });

  it('(A15) the live tender still completes and stores the receipt order', async () => {
    const { result } = line();
    act(() => result.current.startTender('external'));
    const { id } = result.current.order;
    await waitFor(async () => expect((await data(id)).enteredPayment).toBeDefined());
    await act(() => result.current.complete());
    const { stage } = result.current;
    expect(stage.kind).toBe('receipt');
    if (stage.kind !== 'receipt') throw new Error(result.current.error ?? 'missing receipt');
    const stored = (await db.pos_orders.findOne(stage.posOrder.id).exec()).toJSON();
    expect(stored).toEqual(stage.posOrder);
    expect(stored).toMatchObject({ totalMinor: 1000, saleId: id, sessionId,
      payments: [{ method: 'external', amountMinor: 1000, takenAt: expect.any(String), sessionId }] });
    expect(stage.order.payments).toMatchObject([{ method: 'external', amountMinor: 1000 }]);
    expect(stage.order).not.toHaveProperty('enteredPayment');
    expect(stored).not.toHaveProperty('enteredPayment');
    // As before: the draft stays until the receipt is left or the till restarts, still without the pre-fill as a payment.
    expect(await data(id)).toMatchObject({ payments: [], enteredPayment: { amountMinor: 1000 } });
    act(() => result.current.newSale());
    expect(result.current.error).toBeNull();
    await waitFor(async () => expect(await data(id)).toBeNull());
  });
});

describe('opening a draft with an entry', () => {
  it('(B1) a restart restores an unpaid cart, with no parked copy', async () => {
    const { result, unmount } = line();
    act(() => result.current.startTender('external'));
    const { id } = result.current.order;
    await waitFor(async () => expect((await data(id)).enteredPayment).toBeDefined());
    unmount();
    paymentMadeFrom.clear();
    const next = renderSale().result;
    await waitFor(() => expect(next.current.restored).not.toBeNull());
    expect(sentence).toBe('A payment of €10.00 was entered on this sale but never completed. Check whether it was taken before you take payment again.');
    expect(next.current).toMatchObject({ stage: { kind: 'cart' }, error: sentence, demoted: [], order: { id, payments: [], balanceDueMinor: 1000 } });
    expect(next.current.enteredPayment).toEqual({ method: 'external', amountMinor: 1000, sentence });
    expect(await summaries()).toEqual([]);
  });

  it('(J4) a sale saved under an empty register id is parked after a restart and asks when it is opened', async () => {
    const options = { registerId: '' };
    const { result, unmount } = line(1000, options);
    act(() => result.current.startTender('external'));
    const { id } = result.current.order;
    await waitFor(async () => expect(await data(id)).toMatchObject({ enteredPayment: { registerId: '', method: 'external', amountMinor: 1000 } }));
    unmount();
    paymentMadeFrom.clear();
    const next = renderSale(options).result;
    await waitFor(async () => expect(await summaries()).toMatchObject([{ id }]));
    expect(await act(() => next.current.resume(id))).toBeNull();
    expect(next.current.order).toMatchObject({ id, payments: [], paidMinor: 0, balanceDueMinor: 1000 });
    expect(next.current.enteredPayment).toEqual({ method: 'external', amountMinor: 1000, sentence });
    expect(next.current.error).toBe(sentence);
    await act(() => next.current.complete());
    expect(next.current).toMatchObject({ stage: { kind: 'cart' }, error: sentence, order: { id, payments: [] } });
    expect(await db.pos_orders.find().exec()).toEqual([]);
  });

  it.each([true, false])('(B4) keeps the original entry on autosave, restart and re-park, orders %s', async withOrders => {
    const order = cart().getSnapshot();
    await writeOrderDraft(db.pos_drafts, order, undefined, { enteredPayment: note });
    const options = withOrders ? {} : { orders: undefined };
    const first = renderSale(options);
    expect(await act(() => first.result.current.resume(order.id))).toBeNull();
    await waitFor(async () => expect(await data(order.id)).toMatchObject({ live: { sessionId }, enteredPayment: note }));
    first.unmount();
    paymentMadeFrom.clear();
    const { result } = renderSale(options);
    if (withOrders) await waitFor(() => expect(result.current.restored).not.toBeNull());
    else expect(await act(() => result.current.resume(order.id))).toBeNull();
    expect(result.current.error).toBe(sentence);
    expect(await act(() => result.current.park())).toBeNull();
    expect((await data(order.id)).enteredPayment).toEqual(note);
    expect(await act(() => result.current.resume(order.id))).toBeNull();
    expect(result.current.error).toBe(sentence);
  });

  it('(B5) (B6) (B10) keeps the catalogue price but uses current tax and checks coupons', async () => {
    const builder = cart();
    coupon(builder);
    const order = builder.getSnapshot();
    await writeOrderDraft(db.pos_drafts, order, undefined, { enteredPayment: note });
    const currentPrice = vi.fn(() => 2000);
    const { result } = renderSale({ currentPrice }, { ...pricing, taxRatesPpm: { default: 190000 } });
    expect(await act(() => result.current.resume(order.id))).toBeNull();
    expect(currentPrice).not.toHaveBeenCalled();
    expect(result.current.order).toMatchObject({ totalMinor: 1190, taxMinor: 190, lineItems: [{ unitPriceMinor: 1000 }] });
    expect(result.current.error).toBe(`Coupon save was removed: ${COUPONS_UNSUPPORTED}. ${sentence}`);
  });

  it('(B6) tells the changed store total last', async () => {
    const net = { ...pricing, taxRatesPpm: { default: 190000 } };
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(net)),
      storeOrder: { id: '41', revision: `sha256:${'e'.repeat(64)}` } });
    builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addFee({ name: 'Fee', amountMinor: 1000, taxStatus: 'taxable' });
    builder.addPayment({ method: 'external', locked: true, storePaymentId: 'p1', amountMinor: 1000 });
    const order = builder.getSnapshot();
    await writeOrderDraft(db.pos_drafts, order, undefined, { enteredPayment: note });
    const { result } = renderSale({}, { ...net, pricesIncludeTax: true });
    expect(await act(() => result.current.resume(order.id))).toBeNull();
    expect(result.current.error).toBe(`${sentence} ${parkedTotalChanged('€23.80', '€21.90')}`);
  });

  it.each([undefined, { ...note, amountMinor: -1 }])('(B7) (B8) an absent or malformed entry allows edits', async enteredPayment => {
    const order = cart().getSnapshot();
    await writeOrderDraft(db.pos_drafts, order, undefined, { enteredPayment });
    const { result } = renderSale();
    expect(await act(() => result.current.resume(order.id))).toBeNull();
    expect(result.current.enteredPayment).toBeNull();
    expect(result.current.error).toBeNull();
    act(() => { expect(result.current.setUnitPrice(order.lineItems[0].id, 900)).toBeNull(); });
  });

  it('(B9) writes the entry back if the live patch fails after a change to the held builder', async () => {
    const builder = cart();
    coupon(builder);
    const order = builder.getSnapshot();
    await writeOrderDraft(db.pos_drafts, order, undefined, { enteredPayment: note });
    let held!: OrderBuilder;
    const { result } = renderSale({ discountCodes: { ...codes, apply(b) { held = b; coupon(b); } } });
    const doc = await db.pos_drafts.findOne(order.id).exec();
    Object.defineProperty(doc, 'patch', { configurable: true, value: async () => { held.setNote('held'); throw new Error('disk'); } });
    await act(async () => { await expect(result.current.resume(order.id)).rejects.toThrow('disk'); });
    expect(await data(order.id)).toMatchObject({ note: 'held', enteredPayment: note });
  });
});
