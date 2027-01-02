import { Activity, StrictMode, type ReactNode } from 'react';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney, MoneyFormatProvider, paymentMethodOf, type StoreSettings, type TaxRounding } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { couponPricingBasis, createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order, type Payment } from '../order';
import type { CashRoundingPart } from '../order/types';
import type { PaymentDriver } from '../payment-driver';
import { posOrderCollection } from '../pos-order';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import { COUPONS_NEED_CONNECTION, COUPONS_UNSUPPORTED } from './discount-codes';
import { createStorePricedDiscountCodes } from './store-priced-discount-codes';
import { CUSTOMER_RETAX_REFUSED, PARTIAL_UNRESOLVED, PARKED_SALE_SETTINGS_CHANGED, SALE_SETTLE_ONLY, saleLogger, TAX_EXEMPT_REMOVED, useSale } from './use-sale';

// #3203 item 2: a parked sale that holds till money opens at the total and tax it was parked with, or not at all.
// One that holds only the store's (locked) payments opens at today's, and the cashier is told when the total moved.
interface Shop { inclusive: boolean; woo?: boolean; ratePpm?: number; rounding?: TaxRounding }
const settingsOf = ({ inclusive, woo, ratePpm = 190000, rounding }: Shop): StoreSettings => ({ currency: 'EUR', pricesIncludeTax: inclusive, taxRatesPpm: { default: ratePpm },
  ...(rounding ? { taxRounding: rounding } : {}),
  ...(woo ? { taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    taxRates: { standard: [{ id: 1, code: 'rate-1', label: 'VAT', rate: (ratePpm / 10000).toFixed(4), priority: 1, compound: false, shipping: true }] } } : {}) });
const NET: Shop = { inclusive: false }, GROSS: Shop = { inclusive: true };
const WOO_NET: Shop = { inclusive: false, woo: true }, WOO_GROSS: Shop = { inclusive: true, woo: true };
const at = '2026-12-23T10:00:00.000Z';
const pendingCard = { method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', paymentIntentId: 'pi_1' } as const;
type Options = Partial<Parameters<typeof useSale>[1]>;
type Sale = { current: ReturnType<typeof useSale> };
type Leg = Omit<Payment, 'id' | 'amountMinor'> & { amountMinor?: number };

interface Parked {
  prices?: number[]; untaxedLine?: boolean; fee?: boolean; shipping?: boolean; coupon?: 'ordinary' | 'carried'; exempt?: boolean;
  /** Cash for the whole total unless given; null parks the sale with no payment. */
  leg?: Leg | null;
  /** A second payment, after `leg`. */
  also?: Leg & { amountMinor: number };
  rounding?: Pick<CashRoundingPart, 'kind' | 'minor'>; storeOrder?: Order['storeOrder'];
}
/** A sale of 10.00 with, as asked, a fee and shipping of 10.00 and a store-priced coupon worth 1.00, as it is parked in `shop`. */
function build(shop: Shop, { prices = [1000], untaxedLine, fee, shipping, coupon, exempt, leg = { method: 'cash' }, also, rounding, storeOrder }: Parked = {}) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settingsOf(shop))), ...(storeOrder ? { storeOrder } : {}) });
  const [lineId] = prices.map((amount, index) => builder.addLine({ productId: `p${index}`, variantId: `v${index}`, name: 'Shirt',
    ...(untaxedLine ? { taxStatus: 'none' as const } : {}), unitPrice: { amount, currency: 'EUR' } }));
  if (fee) builder.addFee({ name: 'Wrapping', amountMinor: 1000, taxStatus: 'taxable' });
  if (shipping) builder.addShipping({ name: 'Post', amountMinor: 1000, taxStatus: 'taxable' });
  if (coupon) builder.setCoupons(['save'], { kind: 'store-priced', ...(coupon === 'carried' ? { carried: true as const } : {}), basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  if (exempt) builder.setTaxExempt(true);
  if (leg) builder.addPayment({ ...leg, amountMinor: leg.amountMinor ?? builder.getSnapshot().totalMinor + (rounding?.minor ?? 0), takenAt: at }, rounding);
  if (also) builder.addPayment({ ...also, takenAt: at });
  return builder;
}
const paid = (shop: Shop, sale?: Parked): Order => build(shop, sale).getSnapshot();
const figures = ({ subtotalMinor, discountMinor, taxMinor, totalMinor, paidMinor, balanceDueMinor, changeDueMinor }: Order) =>
  ({ subtotalMinor, discountMinor, taxMinor, totalMinor, paidMinor, balanceDueMinor, changeDueMinor });
/** T8's sale: no coupon, a line and a fee, 23.80 in all with prices without tax and 21.90 once the fee's price includes it. */
const lineAndFee: Parked = { fee: true };
const lockedLeg = { method: 'external', reference: 'Cash', storePaymentId: 'p1', locked: true } as const;
/** T8's sale as a reopened store order, paid in full in the store. */
const lockedOnly: Parked = { ...lineAndFee, storeOrder: { id: '41', revision: `sha256:${'e'.repeat(64)}` }, leg: lockedLeg };
const perLine: TaxRounding = { granularity: 'per_line_items', mode: 'half_away_from_zero' };
const told = (from: string, to: string) => `The total of this sale was ${from} when it was parked. It is now ${to}.`;

describe('useSale resume of a parked sale that holds money and whose total or tax would move (#3203)', () => {
  let db: RxDatabase;
  const errors: LogEntry[] = [];
  beforeEach(async () => {
    db = await createRxDatabase({ name: `paidmoved${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
    errors.length = 0;
    saleLogger.addSink({ id: 'paid-moved-errors', levels: ['error'], write: (entry) => errors.push(entry) });
  });
  afterEach(async () => {
    saleLogger.removeSink('paid-moved-errors');
    cleanup();
    await db.remove();
  });

  function renderSale(shop: Shop, options: Options = {}, locale?: string) {
    const settings = settingsOf(shop);
    return renderHook(() => useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12, coupons: true },
      drafts: db.pos_drafts, onSaleCompleted: async (sold: unknown) => { await db.pos_orders.insert(sold); }, ...options }),
    { wrapper: ({ children }: { children: ReactNode }) => <MoneyFormatProvider locale={locale}><TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider></MoneyFormatProvider> });
  }
  const stored = async (id: string) => (await db.pos_drafts.findOne(id).exec())?.toJSON();
  /** A sale that holds money keeps its stored copy, marked as open in a till (#3606). */
  async function expectKept(order: Order, shown: Order) {
    const kept = JSON.parse((await stored(order.id))!.data);
    expect(kept).toMatchObject({ id: order.id, open: { at: expect.any(String) }, totalMinor: shown.totalMinor, taxMinor: shown.taxMinor });
    expect(kept.payments).toEqual(JSON.parse(JSON.stringify(order.payments)));
  }
  const resume = (result: Sale, id: string) => act(async () => result.current.resume(id));
  function expectEmptyCart(result: Sale, id: string) {
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [], totalMinor: 0 });
    expect(result.current.order).not.toHaveProperty('fees');
    expect(result.current.order).not.toHaveProperty('coupons');
    expect(result.current.stage).toEqual({ kind: 'cart' });
    expect(result.current.switching).toBe(false);
  }
  /** The refusal, whole: an empty cart, the draft as it was, and one error with the id and the four figures and no more. */
  async function expectRefused(result: Sale, order: Order, before: unknown, answer: unknown, [totalMinor, taxMinor]: readonly [number, number]) {
    expect(answer).toBe(PARKED_SALE_SETTINGS_CHANGED);
    expectEmptyCart(result, order.id);
    expect(before).toBeDefined();
    expect(JSON.stringify(await stored(order.id))).toBe(JSON.stringify(before));
    expect(errors.map((entry) => entry.data)).toEqual([{ draftId: order.id,
      parkedTotalMinor: order.totalMinor, parkedTaxMinor: order.taxMinor, totalMinor, taxMinor }]);
  }
  /** Parks `sale` in `from`, resumes it in `to`: refused, since its [total, tax] of `parked` would be `today`. */
  async function refusedRow(from: Shop, to: Shop, sale: Parked, parked: readonly [number, number], today: readonly [number, number], options?: Options) {
    const order = paid(from, sale);
    expect([order.totalMinor, order.taxMinor]).toEqual(parked);
    await writeOrderDraft(db.pos_drafts, order);
    const before = await stored(order.id);
    const hook = renderSale(to, options);
    const cartId = hook.result.current.order.id;
    const answer = await resume(hook.result, order.id);
    await expectRefused(hook.result, order, before, answer, today);
    expect(hook.result.current.order.id).toBe(cartId);
    expect(hook.result.current.error).toBeNull();
    return { order, before, ...hook };
  }
  /** Parks `sale` in `from`, resumes it in `to`: a till payment is in motion, so it opens settle only at the `parked` figures. */
  async function settleOnlyRow(from: Shop, to: Shop, sale: Parked, parked: readonly [number, number]) {
    const order = paid(from, sale);
    expect([order.totalMinor, order.taxMinor]).toEqual(parked);
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = renderSale(to);
    expect(await resume(result, order.id)).toBeNull();
    expect(result.current).toMatchObject({ settleOnly: true, error: SALE_SETTLE_ONLY });
    expect(figures(result.current.order)).toEqual(figures(order));
    expect(result.current.order.payments).toEqual(order.payments);
    return order;
  }
  async function expectOpened(result: Sale, order: Order, answer: unknown) {
    expect(answer).toBeNull();
    expect(result.current.order.id).toBe(order.id);
    expect(figures(result.current.order)).toEqual(figures(order));
    expect(result.current.order.payments).toEqual(order.payments);
    expect(result.current.error).toBeNull();
    await expectKept(order, result.current.order);
    expect(errors).toEqual([]);
  }

  it('T1: WooCommerce, a coupon and a taxed fee, net prices to prices with tax: refused', async () => {
    await refusedRow(WOO_NET, WOO_GROSS, { coupon: 'ordinary', fee: true }, [2261, 361], [2071, 331]);
  });

  it('T2: WooCommerce, a coupon and a taxed fee, prices with tax to net prices: refused', async () => {
    await refusedRow(WOO_GROSS, WOO_NET, { coupon: 'ordinary', fee: true }, [1900, 304], [2090, 334]);
  });

  it.each([
    ['net prices to prices with tax', WOO_NET, WOO_GROSS, [2261, 361], [2071, 331]],
    ['prices with tax to net prices', WOO_GROSS, WOO_NET, [1900, 304], [2090, 334]],
  ] as const)('T3: WooCommerce, a coupon and taxed shipping, %s: refused', async (_row, from, to, parked, today) => {
    await refusedRow(from, to, { coupon: 'ordinary', shipping: true }, parked, today);
  });

  it('T4: generic, a coupon, an untaxed line and taxed shipping, net prices to prices with tax: refused', async () => {
    await refusedRow(NET, GROSS, { coupon: 'ordinary', untaxedLine: true, shipping: true }, [2090, 190], [1900, 160]);
  });

  it('T5: generic, a coupon, an untaxed line and a taxed fee, prices with tax to net prices: refused', async () => {
    await refusedRow(GROSS, NET, { coupon: 'ordinary', untaxedLine: true, fee: true }, [1900, 160], [2090, 190]);
  });

  it('T6: a paid tax-exempt sale whose exemption is no longer offered is refused, not taxed', async () => {
    await refusedRow(NET, NET, { ...lineAndFee, exempt: true }, [2000, 0], [2380, 380]);
  });

  it('T7: a paid tax-exempt sale is refused once prices include tax', async () => {
    await refusedRow(NET, GROSS, { ...lineAndFee, exempt: true }, [2000, 0], [2190, 350],
      { capabilities: { orderCreate: 12, coupons: true, taxExempt: true, taxExemptCoupons: true } });
  });

  it('T8: generic, no coupon, a line and a fee, net prices to prices with tax: refused', async () => {
    await refusedRow(NET, GROSS, lineAndFee, [2380, 380], [2190, 350]);
  });

  it('T9: WooCommerce, a coupon and nothing else, one cent: refused', async () => {
    // 1.50 net after the coupon: 0.285 tax rounds up with net prices and down with prices that include tax.
    await refusedRow(WOO_NET, WOO_GROSS, { coupon: 'ordinary', prices: [250] }, [179, 29], [178, 28]);
  });

  it('T10: the same total with another tax, from another tax rounding: refused', async () => {
    // Three lines of 0.10 with tax included: 0.048 tax on the order, 0.016 on each line.
    await refusedRow(GROSS, { ...GROSS, rounding: { granularity: 'per_line_items', mode: 'half_away_from_zero' } }, { prices: [10, 10, 10] }, [30, 5], [30, 6]);
  });

  it('T11: a card payment in motion and no other: opens settle only', async () => {
    const order = await settleOnlyRow(NET, GROSS, { ...lineAndFee, leg: pendingCard }, [2380, 380]);
    expect(order.payments).toMatchObject([{ status: 'pending', amountMinor: 2380 }]);
  });

  it('T12: a card payment in motion keeps the parked price when the price of today is another', async () => {
    const order = paid(NET, { ...lineAndFee, leg: pendingCard });
    await writeOrderDraft(db.pos_drafts, order);
    const currentPrice = vi.fn(() => 1500);
    const { result } = renderSale(NET, { currentPrice });
    await expectOpened(result, order, await resume(result, order.id));
    expect(result.current.order.lineItems[0]).toMatchObject({ unitPriceMinor: 1000, taxLines: [{ ratePpm: 190000 }] });
  });

  it('T13: a card payment in motion keeps the parked rate when the rate of today is another', async () => {
    const order = paid(NET, { ...lineAndFee, leg: pendingCard });
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = renderSale({ ...NET, ratePpm: 200000 });
    await expectOpened(result, order, await resume(result, order.id));
    expect([...result.current.order.lineItems, ...result.current.order.fees!].map((item) => item.taxLines[0].ratePpm)).toEqual([190000, 190000]);
  });

  it.each([
    ['no payment', null],
    ['a voided payment only', { method: 'cash', status: 'voided', amountMinor: 2380 }],
  ] as const)('T14: with %s the sale opens at the figures of today', async (_row, leg) => {
    const order = paid(NET, { ...lineAndFee, leg });
    expect(figures(order)).toMatchObject({ totalMinor: 2380, taxMinor: 380, paidMinor: 0 });
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = renderSale(GROSS);
    expect(await resume(result, order.id)).toBeNull();
    expect(result.current.order).toMatchObject({ id: order.id, totalMinor: 2190, taxMinor: 350, paidMinor: 0 });
    if (leg) await expectKept(order, result.current.order); // a cancelled payment is on record too
    else expect(await stored(order.id)).toBeUndefined();
    expect(errors).toEqual([]);
  });

  it('T15: a paid sale with a cash rounding entry opens with its entry under the settings it was parked under', async () => {
    const builder = build(NET, { prices: [1001], fee: true, rounding: { kind: 'settle', minor: -1 } }), order = builder.getSnapshot();
    expect(order).toMatchObject({ totalMinor: 2380, paidMinor: 2380, balanceDueMinor: 0, cashRoundings: [{ paymentId: order.payments[0].id, minor: -1 }] });
    await writeOrderDraft(db.pos_drafts, order, builder.getCashRoundingParts());
    const { result } = renderSale(NET);
    await expectOpened(result, order, await resume(result, order.id));
    expect(result.current.order.cashRoundings).toEqual(order.cashRoundings);
  });

  it('T16: a reopened store order with a locked payment opens under the settings it was parked under', async () => {
    const order = paid(NET, { ...lineAndFee, storeOrder: { id: '41', revision: `sha256:${'e'.repeat(64)}` },
      leg: { method: 'external', reference: 'Cash', storePaymentId: 'p1', locked: true } });
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = renderSale(NET);
    await expectOpened(result, order, await resume(result, order.id));
    expect(result.current.order).toMatchObject({ storeOrder: { id: '41' }, payments: [{ locked: true, amountMinor: 2380 }] });
  });

  it.each([['paid in full', 2261], ['part-paid', 500]] as const)('T17: a carried coupon is no exception, %s: refused', async (_row, amountMinor) => {
    await refusedRow(NET, GROSS, { coupon: 'carried', fee: true, leg: { method: 'cash', amountMinor } }, [2261, 361], [2071, 331]);
  });

  it('T18: a carried sale parked stale that does not move opens, still stale', async () => {
    const order: Order = { ...paid(NET, { coupon: 'carried', fee: true }), couponPricesStale: true };
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = renderSale(NET);
    await expectOpened(result, order, await resume(result, order.id));
    expect(result.current.order.couponPricesStale).toBe(true);
  });

  it('T19: after the refusal the setting is changed back: the sale opens and is stored as it was parked', async () => {
    const { order, unmount } = await refusedRow(NET, GROSS, lineAndFee, [2380, 380], [2190, 350]);
    unmount();
    errors.length = 0;
    const { result } = renderSale(NET);
    await expectOpened(result, order, await resume(result, order.id));
    expect(result.current.order.display).toEqual(order.display);
    await act(async () => { await result.current.complete(); });
    expect(result.current.error).toBeNull();
    expect(result.current.stage.kind).toBe('receipt');
    const rows = (await db.pos_orders.find().exec()).map((doc) => doc.toJSON());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ saleId: order.id, totalMinor: 2380, taxMinor: 380, payments: [{ method: 'cash', amountMinor: 2380 }] });
  });

  it('T20: switchSale to it with another sale live parks that sale and answers with the refusal', async () => {
    const order = paid(NET, lineAndFee), other = paid(GROSS, { prices: [500], leg: null });
    await writeOrderDraft(db.pos_drafts, order);
    await writeOrderDraft(db.pos_drafts, other);
    const before = await stored(order.id);
    const { result } = renderSale(GROSS);
    expect(await resume(result, other.id)).toBeNull();
    expect(await stored(other.id)).toBeUndefined();
    const answer = await act(async () => result.current.switchSale(order.id));
    await expectRefused(result, order, before, answer, [2190, 350]);
    expect(result.current.order.id).not.toBe(other.id);
    expect(JSON.parse((await stored(other.id))!.data)).toMatchObject({ id: other.id, totalMinor: 500, lineItems: [{ id: other.lineItems[0].id }] });
  });

  it('T21: as the newest live record at start-up it becomes an unfinished parked sale', async () => {
    const order = paid(NET, lineAndFee);
    await writeOrderDraft(db.pos_drafts, order, undefined, { live: { sessionId: 's1', registerId: 'register-1', at } });
    const { result } = renderSale(GROSS, { orders: db.pos_orders, session: { id: 's1', sessions: {} as RegisterSessionCollection } });
    await waitFor(() => expect(result.current.demoted).toHaveLength(1));
    expect(result.current.demoted).toMatchObject([{ id: order.id, reason: 'not-restored' }]);
    const { unfinished, ...rest } = JSON.parse((await stored(order.id))!.data);
    expect(unfinished).toMatchObject({ sessionId: 's1' });
    expect(rest).toEqual(JSON.parse(JSON.stringify(order)));
    expect(result.current.restored).toBeNull();
    expectEmptyCart(result, order.id);
    expect(errors.map((entry) => entry.data)).toEqual([{ draftId: order.id, parkedTotalMinor: 2380, parkedTaxMinor: 380, totalMinor: 2190, taxMinor: 350 }]);
  });

  it('T22: the refusal leaves the customer already set on the empty cart', async () => {
    const order = paid(NET, lineAndFee);
    await writeOrderDraft(db.pos_drafts, order);
    const before = await stored(order.id);
    const { result } = renderSale(GROSS);
    act(() => { result.current.setCustomer({ id: 'customer-2', name: 'Ada' }); });
    const cartId = result.current.order.id;
    await expectRefused(result, order, before, await resume(result, order.id), [2190, 350]);
    expect(result.current.order).toMatchObject({ id: cartId, customer: { id: 'customer-2', name: 'Ada' } });
  });

  describe('when every payment that counts is the store\'s (locked)', () => {
    /** The sale opened at `today`'s [total, tax] with its payments as parked; its stored copy stays. */
    async function expectMovedOpen(result: Sale, order: Order, [totalMinor, taxMinor]: readonly [number, number]) {
      expect(result.current.order).toMatchObject({ id: order.id, totalMinor, taxMinor });
      expect(result.current.order.payments).toEqual(order.payments);
      await expectKept(order, result.current.order);
      expect(errors).toEqual([]);
    }
    /** Parks `sale` in `from` and resumes it in `to`: it opens, its [total, tax] of `parked` now `today`. */
    async function openedRow(from: Shop, to: Shop, sale: Parked, parked: readonly [number, number], today: readonly [number, number], locale?: string) {
      const order = paid(from, sale);
      expect([order.totalMinor, order.taxMinor]).toEqual(parked);
      await writeOrderDraft(db.pos_drafts, order);
      const { result } = renderSale(to, {}, locale);
      expect(await resume(result, order.id)).toBeNull();
      await expectMovedOpen(result, order, today);
      return result;
    }

    it('L1: paid in full and the total goes down: opens at the figures of today and says so', async () => {
      const result = await openedRow(NET, GROSS, lockedOnly, [2380, 380], [2190, 350]);
      expect(result.current.order).toMatchObject({ paidMinor: 2380, payments: [{ locked: true, amountMinor: 2380 }] });
      expect(result.current.error).toBe(told('€23.80', '€21.90'));
    });

    it('L2: paid in full and the total goes up: opens with the difference to pay and says so', async () => {
      const result = await openedRow(GROSS, NET, lockedOnly, [2000, 319], [2190, 350]);
      expect(result.current.order).toMatchObject({ paidMinor: 2000, balanceDueMinor: 190 });
      expect(result.current.error).toBe(told('€20.00', '€21.90'));
    });

    it('L3: only the tax moves: opens and says nothing', async () => {
      const result = await openedRow(GROSS, { ...GROSS, rounding: perLine }, { ...lockedOnly, fee: false, prices: [10, 10, 10] }, [30, 5], [30, 6]);
      expect(result.current.error).toBeNull();
    });

    it('L8: a captured till payment beside the locked one: refused', async () => {
      const { order } = await refusedRow(NET, GROSS, { ...lockedOnly, leg: { ...lockedLeg, amountMinor: 500 }, also: { method: 'cash', amountMinor: 1880 } }, [2380, 380], [2190, 350]);
      expect(order.payments).toMatchObject([{ locked: true, amountMinor: 500 }, { amountMinor: 1880 }]);
    });

    it.each([
      ['L9: a pending', { ...pendingCard, amountMinor: 1880 }],
      ['L10: an authorized', { ...pendingCard, status: 'authorized', amountMinor: 1880 }],
    ] as const)('%s till payment beside the locked one: opens settle only', async (_row, also) => {
      const order = await settleOnlyRow(NET, GROSS, { ...lockedOnly, leg: { ...lockedLeg, amountMinor: 500 }, also }, [2380, 380]);
      expect(order.payments).toMatchObject([{ locked: true, amountMinor: 500 }, { amountMinor: 1880 }]);
    });

    it('L11: a captured till payment beside the locked one and only the tax moves: refused', async () => {
      // Three lines of 10.00 with tax included: 4.79 tax on the order, 1.60 on each line.
      await refusedRow(GROSS, { ...GROSS, rounding: perLine }, { ...lockedOnly, fee: false, prices: [1000, 1000, 1000],
        leg: { ...lockedLeg, amountMinor: 500 }, also: { method: 'cash', amountMinor: 2500 } }, [3000, 479], [3000, 480]);
    });

    it.each(['voided', 'failed'] as const)('L12: a %s till payment beside the locked one does not hold the total', async (status) => {
      const result = await openedRow(NET, GROSS, { ...lockedOnly, also: { method: 'cash', status, amountMinor: 2380 } }, [2380, 380], [2190, 350]);
      expect(result.current.order).toMatchObject({ paidMinor: 2380, payments: [{ locked: true }, { status }] });
      expect(result.current.error).toBe(told('€23.80', '€21.90'));
    });

    it('a voided locked payment and no other counts for nothing: opens and says nothing', async () => {
      const result = await openedRow(NET, GROSS, { ...lockedOnly, leg: { ...lockedLeg, status: 'voided' } }, [2380, 380], [2190, 350]);
      expect(result.current.error).toBeNull();
    });

    it('L14: a coupon refused on resume is told first, the total last', async () => {
      const result = await openedRow(NET, NET, { ...lockedOnly, coupon: 'ordinary' }, [2261, 361], [2380, 380]);
      expect(result.current.order).not.toHaveProperty('coupons');
      expect(result.current.error).toBe(`Coupon save was removed: ${COUPONS_UNSUPPORTED}. ${told('€22.61', '€23.80')}`);
    });

    it('L15: an exemption no longer offered is told first, the total last', async () => {
      const result = await openedRow(NET, NET, { ...lockedOnly, exempt: true }, [2000, 0], [2380, 380]);
      expect(result.current.order).not.toHaveProperty('taxExempt');
      expect(result.current.error).toBe(`${TAX_EXEMPT_REMOVED} ${told('€20.00', '€23.80')}`);
    });

    it('L16: through switchSale the sentence is still there once it has answered', async () => {
      const order = paid(NET, lockedOnly), other = paid(GROSS, { prices: [500], leg: null });
      await writeOrderDraft(db.pos_drafts, order);
      await writeOrderDraft(db.pos_drafts, other);
      const { result } = renderSale(GROSS);
      expect(await resume(result, other.id)).toBeNull();
      expect(await act(async () => result.current.switchSale(order.id))).toBeNull();
      await expectMovedOpen(result, order, [2190, 350]);
      expect(await stored(other.id)).toBeDefined();
      expect(result.current.switching).toBe(false);
      expect(result.current.error).toBe(told('€23.80', '€21.90'));
    });

    it('L17: as the newest live record at start-up it is the live sale, the sentence still there after the scan', async () => {
      const order = paid(NET, lockedOnly), older = paid(GROSS, { prices: [500], leg: null });
      const live = { sessionId: 's1', registerId: 'register-1' };
      await writeOrderDraft(db.pos_drafts, order, undefined, { live: { ...live, at } });
      await writeOrderDraft(db.pos_drafts, older, undefined, { live: { ...live, at: '2026-12-23T09:00:00.000Z' } });
      const { result } = renderSale(GROSS, { orders: db.pos_orders, session: { id: 's1', sessions: {} as RegisterSessionCollection } });
      // The scan demotes the older record after it has opened the newest one.
      await waitFor(() => expect(result.current.demoted).toMatchObject([{ id: older.id }]));
      expect(result.current.restored).not.toBeNull();
      expect(result.current.order).toMatchObject({ id: order.id, totalMinor: 2190, taxMinor: 350, payments: [{ locked: true, amountMinor: 2380 }] });
      expect(errors).toEqual([]);
      expect(result.current.error).toBe(told('€23.80', '€21.90'));
    });

    it('L18: the amounts are written in the money format of the screen', async () => {
      const result = await openedRow(NET, GROSS, lockedOnly, [2380, 380], [2190, 350], 'de-DE');
      const [from, to] = [2380, 2190].map((amount) => formatMoney({ amount, currency: 'EUR' }, 'de-DE')!);
      expect(from).toMatch(/^23,80\s€$/);
      expect(result.current.error).toBe(told(from, to));
    });

    describe('the sentence while the total moves again', () => {
      const sentence = told('€23.80', '€21.90');
      const couponGone = `Coupon save was removed: ${COUPONS_UNSUPPORTED}.`;
      const withPost: Parked = { ...lockedOnly, fee: false, shipping: true };
      const more = { name: 'More', amountMinor: 500, taxStatus: 'taxable' } as const;
      const [cap] = catalogueEntries([{ id: 9, name: 'Cap', price: '5.00' }], traits, { currency: 'EUR' });
      const opened = (sale: Parked = lockedOnly) => openedRow(NET, GROSS, sale, [2380, 380], [2190, 350]);
      function expectTotal(result: Sale, totalMinor: number, error: string | null) {
        expect(result.current.order.totalMinor).toBe(totalMinor);
        expect(result.current.error).toBe(error);
      }

      it('U2, U7: another quantity takes it away, and the first quantity brings it back', async () => {
        const result = await opened(), [{ id }] = result.current.order.lineItems;
        expectTotal(result, 2190, sentence);
        act(() => { expect(result.current.setQuantity(id, 2)).toBeNull(); });
        expectTotal(result, 3380, null);
        act(() => { expect(result.current.setQuantity(id, 1)).toBeNull(); });
        expectTotal(result, 2190, sentence);
      });

      it.each<[string, Parked, (sale: Sale['current']) => unknown, number]>([
        ['U3: a fee is added', lockedOnly, (sale) => sale.addFee(more), 2690],
        ['U3: the fee is changed', lockedOnly, (sale) => sale.updateFee(sale.order.fees![0].id, { amountMinor: 1500 }), 2690],
        ['U3: the fee is removed', lockedOnly, (sale) => sale.removeFee(sale.order.fees![0].id), 1190],
        ['U3: shipping is added', lockedOnly, (sale) => sale.addShipping(more), 2690],
        ['U3: shipping is changed', withPost, (sale) => sale.updateShipping(sale.order.shipping![0].id, { amountMinor: 1500 }), 2690],
        ['U3: shipping is removed', withPost, (sale) => sale.removeShipping(sale.order.shipping![0].id), 1190],
        ['U4: a unit price is changed', lockedOnly, (sale) => sale.setUnitPrice(sale.order.lineItems[0].id, 1500), 2785],
      ])('%s: it goes', async (_row, sale, change, totalMinor) => {
        const result = await opened(sale);
        expectTotal(result, 2190, sentence);
        act(() => { change(result.current); });
        expectTotal(result, totalMinor, null);
      });

      it('U5: a customer with the same rates leaves the total and the sentence', async () => {
        const result = await opened();
        act(() => { result.current.setCustomer({ id: 'customer-2', name: 'Ada' }); });
        expect(result.current.order.customer?.id).toBe('customer-2');
        expectTotal(result, 2190, sentence);
      });

      it('U5: a customer with other rates is refused while the payment is there: the total stays, the refusal is told', async () => {
        const order = paid(NET, lockedOnly);
        await writeOrderDraft(db.pos_drafts, order);
        const [base, other] = [190000, 70000].map((ratePpm) => createTaxContext(taxProviderProps(settingsOf({ ...GROSS, ratePpm }))));
        const { result } = renderSale(GROSS, { taxContextFor: (customer) => ({ taxContext: customer ? other : base,
          location: { taxBasedOn: 'base', addressUsed: 'base', location: { country: 'DE', state: '', city: '', postcode: '' } } }) });
        expect(await resume(result, order.id)).toBeNull();
        expectTotal(result, 2190, sentence);
        act(() => { result.current.setCustomer({ id: 'customer-2', name: 'Ada' }); });
        expect(result.current.order.customer).toBeNull();
        expectTotal(result, 2190, CUSTOMER_RETAX_REFUSED);
      });

      it('U6: the message of a coupon dropped on the same resume stays', async () => {
        const result = await openedRow(NET, NET, { ...lockedOnly, coupon: 'ordinary' }, [2261, 361], [2380, 380]);
        expectTotal(result, 2380, `${couponGone} ${told('€22.61', '€23.80')}`);
        act(() => { expect(result.current.setQuantity(result.current.order.lineItems[0].id, 2)).toBeNull(); });
        expectTotal(result, 3570, couponGone);
      });

      it.each<[string, Parked, number, string]>([
        ['the same total, a coupon and its own two totals', { ...lockedOnly, coupon: 'ordinary' }, 2190, `${couponGone} ${told('€22.61', '€21.90')}`],
        ['another total, its own two totals', { ...lockedOnly, prices: [500] }, 1595, told('€17.85', '€15.95')],
        ['another total, a coupon and no payment', { ...lineAndFee, prices: [500], coupon: 'ordinary', leg: null }, 1595, couponGone],
      ])('U8: parked again, the next sale tells its own message whole: %s', async (_row, sale, totalMinor, message) => {
        const next = paid(NET, sale);
        await writeOrderDraft(db.pos_drafts, next);
        const result = await opened();
        expectTotal(result, 2190, sentence);
        expect(await act(async () => result.current.switchSale(next.id))).toBeNull();
        expect(result.current.order.id).toBe(next.id);
        expectTotal(result, totalMinor, message);
      });

      it('U9: starting a payment clears it, and it stays away back in the cart', async () => {
        const result = await opened();
        act(() => { result.current.startTender('cash'); });
        expect(result.current.stage.kind).toBe('tender');
        expectTotal(result, 2190, null);
        act(() => { result.current.cancelTender(); });
        expectTotal(result, 2190, null);
      });

      it('U9: adding a line clears it, and it stays away once the line is removed', async () => {
        const result = await opened();
        act(() => { result.current.add(cap, traits); });
        expectTotal(result, 2690, null);
        act(() => { result.current.remove(result.current.order.lineItems[1].id); });
        expectTotal(result, 2190, null);
      });

      it('U10: the tax rate of the store moved while it was parked: it opens at the parked rate and total and says nothing', async () => {
        const result = await openedRow(NET, { ...NET, ratePpm: 200000 }, lockedOnly, [2380, 380], [2380, 380]);
        expect([...result.current.order.lineItems, ...result.current.order.fees!].map((item) => item.taxLines[0].ratePpm)).toEqual([190000, 190000]);
        expect(result.current.error).toBeNull();
      });
    });
  });

  it('L7: an authorized card payment and no other: opens settle only', async () => {
    await settleOnlyRow(NET, GROSS, { ...lineAndFee, leg: { ...pendingCard, status: 'authorized' } }, [2380, 380]);
  });

  describe('when the last payment that holds the parked rates ends (#3222)', () => {
    const NET20: Shop = { ...NET, ratePpm: 200000 };
    const cash5 = { method: 'cash', amountMinor: 500 } as const;
    const nearest5 = { incrementMinor: 5, mode: 'nearest' } as const;
    const moved = told('€23.80', '€24.00');
    const card: Parked = { ...lineAndFee, leg: { ...pendingCard, amountMinor: 1880 } };
    const [cap] = catalogueEntries([{ id: 9, name: 'Cap', price: '5.00' }], traits, { currency: 'EUR' });
    /** Parks `sale` at 19 % and resumes it in `to`: it opens as it was parked and says nothing. */
    async function held(sale: Parked, to = NET20, options?: Options) {
      const builder = build(NET, sale), order = builder.getSnapshot();
      await writeOrderDraft(db.pos_drafts, order, builder.getCashRoundingParts());
      const hook = renderSale(to, options);
      await expectOpened(hook.result, order, await resume(hook.result, order.id));
      return hook;
    }
    const endLeg = (result: Sale, index = 0) => act(() => { expect(result.current.voidTender(result.current.order.payments[index].id)).toBe(true); });
    function expectTold(result: Sale, totalMinor: number, error: string | null) {
      expect(result.current.order.totalMinor).toBe(totalMinor);
      expect(result.current.error).toBe(error);
    }
    const settled = (outcome: 'cancelled' | 'declined') => (sale: Sale['current'], legId: string) => {
      const settle = async (input: { amountMinor: number }) => ({ outcome, amountMinor: input.amountMinor, providerRefs: {}, receipt: {}, transport: 'network' });
      return sale.settleTerminalLeg({ legId, driver: { capabilities: {}, settle } as unknown as PaymentDriver, method: paymentMethodOf('external'), transport: 'network' });
    };

    it.each<[string, Leg, (sale: Sale['current'], id: string) => unknown, 'voided' | 'failed']>([
      ['E1: a pending card is voided', card.leg!, (sale, id) => sale.voidTender(id), 'voided'],
      ['E2: an authorized card is declined', { ...pendingCard, status: 'authorized' }, (sale, id) => sale.setTenderStatus(id, 'failed'), 'failed'],
      ['E2: a pending card is declined by the driver', card.leg!, settled('declined'), 'failed'],
      ['E3: captured cash is voided', cash5, (sale, id) => sale.voidTender(id), 'voided'],
      ['E3: a captured manual card is voided', { method: 'external', amountMinor: 500 }, (sale, id) => sale.voidTender(id), 'voided'],
      ['E4: a reader payment is cancelled through the driver', card.leg!, settled('cancelled'), 'voided'],
      ['E4: a reader payment charged in part is voided at the reader', { ...pendingCard, partial: { chargedMinor: 900, status: 'captured', providerRefs: {} } },
        (sale, id) => sale.resolvePartialTender(id, 'voided'), 'voided'],
    ])('%s: the total before and the total now are told', async (_row, leg, end, status) => {
      const { result } = await held({ ...lineAndFee, leg });
      await act(async () => { await end(result.current, result.current.order.payments[0].id); });
      expect(result.current.order.payments).toMatchObject([{ status }]);
      expectTold(result, 2400, moved);
    });

    it('E5, E6: another parked payment keeps the hold; the message comes with the last one', async () => {
      const { result } = await held({ ...card, also: cash5 });
      endLeg(result);
      expectTold(result, 2380, null);
      endLeg(result, 1);
      expectTold(result, 2400, moved);
    });

    it('E7: at the rate it was parked at it says nothing', async () => {
      const { result } = await held(card, NET);
      endLeg(result);
      expectTold(result, 2380, null);
    });

    it('E16: with prices that include tax the total stays, the tax moves with the line, and nothing is told (#3669)', async () => {
      const builder = build(GROSS, { ...card, leg: { ...pendingCard, amountMinor: 500 } }), parked = builder.getSnapshot();
      await writeOrderDraft(db.pos_drafts, parked, builder.getCashRoundingParts());
      const { result } = renderSale({ ...GROSS, ratePpm: 200000 });
      await expectOpened(result, parked, await resume(result, parked.id));
      endLeg(result);
      expect(result.current.order.lineItems[0].taxLines.map(({ ratePpm }) => ratePpm)).toEqual([200000]);
      expect(result.current.order.taxMinor).not.toBe(parked.taxMinor);
      expectTold(result, parked.totalMinor, null);
    });

    it.each([['a sale that was never parked says nothing', false], ['a parked one tells it', true]] as const)('E8: the rate changes and the way back to the cart taxes it again: %s', async (_row, parked) => {
      const contexts = [190000, 200000].map((ratePpm) => createTaxContext(taxProviderProps(settingsOf({ ...NET, ratePpm }))));
      let today = 0;
      const options: Options = { taxContextFor: () => ({ taxContext: contexts[today],
        location: { taxBasedOn: 'base', addressUsed: 'base', location: { country: 'DE', state: '', city: '', postcode: '' } } }) };
      const { result } = parked ? await held(card, NET, options) : renderSale(NET, options);
      if (!parked) {
        act(() => { result.current.add(cap, traits); });
        act(() => { result.current.setUnitPrice(result.current.order.lineItems[0].id, 2000); });
      }
      act(() => { result.current.startTender('cash'); });
      if (!parked) act(() => { result.current.addTender({ method: 'external', amountMinor: 1880, status: 'pending' }); });
      expectTold(result, 2380, null);
      today = 1;
      act(() => {
        expect(result.current.voidTender(result.current.order.payments[0].id)).toBe(true);
        result.current.cancelTender();
      });
      // The line and the fee take today's rate, as in a sale that was never parked (#3669).
      expectTold(result, 2400, parked ? moved : null);
    });

    it.each([
      ['E9: the same rate, so only the rounding goes: nothing', NET, -1, 1001, 2380, 2381, null],
      ['E10: another rate: the two totals the screen showed', NET20, -1, 1001, 2380, 2401, told('€23.80', '€24.01')],
      ['another rate, and the rounding that goes hides it: the screen shows one total, so nothing', NET20, 20, 1000, 2400, 2400, null],
    ] as const)('cash with a cash rounding, %s', async (_row, to, minor, price, before, now, message) => {
      const { result } = await held({ prices: [price], fee: true, rounding: { kind: 'settle', minor } }, to, { capabilities: { orderCreate: 12, cashRounding: true } });
      expectTold(result, before, null);
      endLeg(result);
      expectTold(result, now, message);
    });

    it('E11: a kept coupon nothing can price goes with the payment: its message first, the total last', async () => {
      const { result } = await held({ ...card, coupon: 'ordinary' });
      endLeg(result);
      expect(result.current.order).not.toHaveProperty('coupons');
      expectTold(result, 2400, `${COUPONS_UNSUPPORTED}. ${told('€22.61', '€24.00')}`);
    });

    it.each([
      ['to another total: the total told is the one after it', 100, 2280, told('€22.61', '€22.80')],
      ['to the total it had: nothing', 116, 2261, null],
    ] as const)('E11: a kept coupon priced again %s', async (_row, amountMinor, totalMinor, message) => {
      let answer = () => {};
      const price = vi.fn(async (_codes: readonly string[], { order }: { order: Order }) => {
        await new Promise<void>((resolve) => { answer = resolve; });
        return { priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: order.lineItems[0].id, amountMinor }] }]]) };
      });
      const { result } = await held({ ...card, coupon: 'ordinary' }, NET20, { discountCodes: createStorePricedDiscountCodes({ price }) });
      endLeg(result);
      await waitFor(() => expect(price).toHaveBeenCalledTimes(1));
      expect(result.current.order.couponPricesStale).toBe(true);
      expect(result.current.error).toBeNull(); // the store has not answered, so the total can still move
      await act(async () => { answer(); });
      await waitFor(() => expect(result.current.couponsRepricing).toBe(false));
      expect(result.current.order.couponPricesStale).toBeUndefined();
      expectTold(result, totalMinor, message);
    });

    it('E11: an item added while the coupon is priced again takes the message away before it came', async () => {
      let answer = () => {};
      const price = async (_codes: readonly string[], { order }: { order: Order }) => {
        await new Promise<void>((resolve) => { answer = resolve; });
        return { priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: order.lineItems[0].id, amountMinor: 100 }] }]]) };
      };
      const { result } = await held({ ...card, coupon: 'ordinary' }, NET20, { discountCodes: createStorePricedDiscountCodes({ price }) });
      endLeg(result);
      act(() => { result.current.add(cap, traits); });
      await waitFor(async () => { await act(async () => { answer(); }); expect(result.current.order.couponPricesStale).toBeUndefined(); });
      expect(result.current.error).toBeNull();
    });

    it('E11: a store that cannot price the coupon now: its refusal and the total are both there', async () => {
      const discountCodes = createStorePricedDiscountCodes({ price: async () => { throw new Error('The store is offline'); } });
      const { result } = await held({ ...card, coupon: 'ordinary' }, NET20, { discountCodes });
      endLeg(result);
      await waitFor(() => expect(result.current.error).not.toBeNull());
      await waitFor(() => expect(result.current.couponsRepricing).toBe(false));
      const now = formatMoney({ amount: result.current.order.totalMinor, currency: 'EUR' })!;
      expect(result.current.order.totalMinor).not.toBe(2261);
      expect(result.current.error).toContain(COUPONS_NEED_CONNECTION);
      expect(result.current.error!.endsWith(`. ${told('€22.61', now)}`)).toBe(true);
    });

    it('E12: an added item takes it away, and it stays away once the item is removed', async () => {
      const { result } = await held(card);
      endLeg(result);
      expectTold(result, 2400, moved);
      act(() => { result.current.add(cap, traits); });
      expect(result.current.error).toBeNull();
      act(() => { result.current.remove(result.current.order.lineItems[1].id); });
      expectTold(result, 2400, null);
    });

    it('E12: another quantity takes it away', async () => {
      const { result } = await held(card);
      endLeg(result);
      expectTold(result, 2400, moved);
      act(() => { expect(result.current.setQuantity(result.current.order.lineItems[0].id, 2)).toBeNull(); });
      expect(result.current.error).toBeNull();
    });

    it('E13: a started cash payment takes it away and is for the total of now', async () => {
      const { result } = await held(card);
      endLeg(result);
      expectTold(result, 2400, moved);
      act(() => { result.current.startTender('cash'); });
      expectTold(result, 2400, null);
      act(() => { result.current.addTender({ method: 'cash', amountMinor: result.current.order.balanceDueMinor }); });
      expect(result.current.order.payments).toMatchObject([{ status: 'voided' }, { method: 'cash', amountMinor: 2400 }]);
      expect(result.current.order.balanceDueMinor).toBe(0);
    });

    it('E13: voided in the tender stage it stays until the next payment there', async () => {
      const { result } = await held(card);
      act(() => { result.current.startTender('cash'); });
      endLeg(result);
      expectTold(result, 2400, moved);
      act(() => { result.current.addTender({ method: 'cash', amountMinor: 1000 }); });
      expectTold(result, 2400, null);
    });

    it('E14: another parked sale opens without it', async () => {
      const next = paid(NET20, { ...lineAndFee, leg: null, prices: [1000] });
      expect(next.totalMinor).toBe(2400); // the total the message names, on another sale
      await writeOrderDraft(db.pos_drafts, next);
      const { result } = await held(card);
      endLeg(result);
      expectTold(result, 2400, moved);
      expect(await act(async () => result.current.switchSale(next.id))).toBeNull();
      expect(result.current.order.id).toBe(next.id);
      expectTold(result, 2400, null);
    });

    it('the rest of a cancel does not clear it: a second void and the way back to the cart', async () => {
      const { result } = await held(card);
      act(() => { result.current.startTender('cash'); });
      act(() => { result.current.addTender({ method: 'external', amountMinor: 100, status: 'pending' }); });
      endLeg(result);
      expectTold(result, 2400, moved);
      endLeg(result, 1);
      act(() => { result.current.cancelTender(); });
      expect(result.current.stage.kind).toBe('cart');
      expectTold(result, 2400, moved);
    });

    it('a refusal the same action sets is told first, the total last', async () => {
      const { result } = await held(card);
      act(() => {
        const id = result.current.addTender({ method: 'external', amountMinor: 100, status: 'pending' })!;
        expect(result.current.markPartialTender(id, { chargedMinor: 90, status: 'captured', providerRefs: {} })).toBe(true);
      });
      act(() => { expect(result.current.order.payments.map(({ id }) => result.current.voidTender(id))).toEqual([true, false]); });
      expectTold(result, 2400, `${PARTIAL_UNRESOLVED} ${moved}`);
    });

    it('a sale recovered at start-up tells it too', async () => {
      const order = paid(NET, card);
      await writeOrderDraft(db.pos_drafts, order, undefined, { live: { sessionId: 's1', registerId: 'register-1', at } });
      const { result } = renderSale(NET20, { orders: db.pos_orders, session: { id: 's1', sessions: {} as RegisterSessionCollection } });
      await waitFor(() => expect(result.current.restored).not.toBeNull());
      expectTold(result, 2380, null);
      endLeg(result);
      expectTold(result, 2400, moved);
    });

    it('told once: a hidden and shown screen in StrictMode keeps it, and does not bring back one that went', async () => {
      const order = paid(NET, card), settings = settingsOf(NET20), result = {} as Sale;
      await writeOrderDraft(db.pos_drafts, order);
      function Screen() {
        result.current = useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 }, drafts: db.pos_drafts, autosave: false });
        return null;
      }
      const tree = (mode: 'visible' | 'hidden') => <StrictMode><TaxProvider {...taxProviderProps(settings)}><Activity mode={mode}><Screen /></Activity></TaxProvider></StrictMode>;
      const { rerender } = render(tree('visible'));
      const hideAndShow = () => { rerender(tree('hidden')); rerender(tree('visible')); };
      expect(await resume(result, order.id)).toBeNull();
      hideAndShow();
      expectTold(result, 2380, null);
      endLeg(result);
      hideAndShow();
      expectTold(result, 2400, moved);
      act(() => { result.current.startTender('cash'); });
      act(() => { result.current.cancelTender(); });
      hideAndShow();
      expectTold(result, 2400, null);
    });

    describe('and a coupon that cannot be priced again yet (#3223 review)', () => {
      const couponCard: Parked = { ...card, coupon: 'ordinary' };
      const unpriced = told('€22.61', '€24.00'), priced = told('€22.61', '€22.80');
      const offline = `${COUPONS_NEED_CONNECTION}. ${unpriced}`;
      /** The store that prices the coupon: `off` while it cannot be reached, `minor` what the coupon is worth, `hold` a wait before it answers. */
      function couponStore() {
        const store = { off: false, minor: 100, hold: null as Promise<void> | null };
        const price = vi.fn(async (_codes: readonly string[], { order }: { order: Order }) => {
          await store.hold;
          if (store.off) throw new Error('offline');
          return { priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: order.lineItems[0].id, amountMinor: store.minor }] }]]) };
        });
        return { store, price, options: { discountCodes: createStorePricedDiscountCodes({ price }) } satisfies Options };
      }
      const wait = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      const cash = (result: Sale, amountMinor: number) => act(() => { expect(result.current.addTender({ method: 'cash', amountMinor })).not.toBeNull(); });
      /** The parked card is declined while 2.00 of new cash stands: the coupon waits for that cash. */
      async function declinedBesideCash(result: Sale) {
        act(() => { result.current.startTender('cash'); });
        cash(result, 200);
        expect(result.current.error).toBeNull();
        act(() => { expect(result.current.setTenderStatus(result.current.order.payments[0].id, 'failed')).toBe(true); });
        expect(result.current.order.couponPricesStale).toBe(true);
      }
      /** The parked card is voided while the store cannot be reached. */
      async function voidedOffline(result: Sale) {
        endLeg(result);
        await wait();
        expect(result.current.order.couponPricesStale).toBe(true);
      }

      it('K1, K2, K3: told at once, gone with the next payment, and told again once the coupon is priced', async () => {
        const { options, price } = couponStore();
        const { result, rerender } = await held(couponCard, NET20, options);
        await declinedBesideCash(result);
        expectTold(result, 2400, unpriced);
        cash(result, 2200);
        for (let i = 0; i < 3; i++) { rerender(); await wait(); expectTold(result, 2400, null); }
        expect(result.current.order.balanceDueMinor).toBe(0);
        expect(price).not.toHaveBeenCalled();
        endLeg(result, 2);
        await wait();
        expectTold(result, 2400, null);
        endLeg(result, 1);
        await wait();
        expect(result.current.order.couponPricesStale).toBeUndefined();
        expectTold(result, 2280, priced);
      });

      it('K2: the rest in cash with a cash rounding: only the rounding moved the total, so it does not come back', async () => {
        const { options } = couponStore();
        const { result } = await held({ ...couponCard, prices: [1001] }, NET20, { ...options, capabilities: { orderCreate: 12, coupons: true, cashRounding: true } });
        await declinedBesideCash(result);
        expectTold(result, 2401, told('€22.62', '€24.01'));
        act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 2200, rounding: nearest5 })).not.toBeNull(); });
        await wait();
        expectTold(result, 2400, null);
      });

      it('K4: the new cash is voided: the total with the coupon priced takes the place of the first one', async () => {
        const { options } = couponStore();
        const { result } = await held(couponCard, NET20, options);
        await declinedBesideCash(result);
        expectTold(result, 2400, unpriced);
        endLeg(result, 1);
        await wait();
        expectTold(result, 2280, priced);
      });

      it('K5, K6: a store that cannot be reached, a retry that fails and one that does not', async () => {
        const { options, store, price } = couponStore();
        store.off = true;
        const { result } = await held(couponCard, NET20, options);
        await voidedOffline(result);
        expectTold(result, 2400, offline);
        await act(async () => { expect(await result.current.repriceCoupons()).toBe(COUPONS_NEED_CONNECTION); });
        await wait();
        expectTold(result, 2400, offline);
        expect(price).toHaveBeenCalledTimes(2);
        store.off = false;
        await act(async () => { expect(await result.current.repriceCoupons()).toBeNull(); });
        await wait();
        expectTold(result, 2280, priced);
      });

      it.each([
        ['new cash stood in the way', declinedBesideCash, unpriced, async (result: Sale) => { endLeg(result, 1); }],
        ['the store could not be reached', voidedOffline, offline, (result: Sale) => act(async () => { await result.current.repriceCoupons(); })],
      ] as const)('K7: priced to the total it was parked with after %s: the first message goes and nothing is told', async (_row, start, first, settle) => {
        const { options, store } = couponStore();
        store.minor = 116;
        store.off = start === voidedOffline;
        const { result } = await held(couponCard, NET20, options);
        await start(result);
        expectTold(result, 2400, first);
        store.off = false;
        await settle(result);
        await wait();
        expect(result.current.order.couponPricesStale).toBeUndefined();
        expectTold(result, 2261, null);
        act(() => { result.current.removeCoupon('save'); });
        expectTold(result, 2400, null); // the first message is gone, not only hidden while the total is another
      });

      it('K8: another parked sale of the same total opens without it', async () => {
        const next = paid(NET20, { ...lineAndFee, leg: null, prices: [1000] });
        await writeOrderDraft(db.pos_drafts, next);
        const { options, store, price } = couponStore();
        let answer = () => {};
        store.hold = new Promise<void>((resolve) => { answer = resolve; });
        const { result } = await held(couponCard, NET20, options);
        await declinedBesideCash(result);
        expectTold(result, 2400, unpriced);
        endLeg(result, 1); // the till opens no other sale while the new cash stands
        act(() => { result.current.cancelTender(); });
        await waitFor(() => expect(price).toHaveBeenCalledTimes(1));
        expectTold(result, 2400, unpriced);
        expect(await act(async () => result.current.switchSale(next.id))).toBeNull();
        await act(async () => { answer(); });
        await wait();
        expect(result.current.order.id).toBe(next.id);
        expectTold(result, 2400, null);
      });

      it('K8: the sale is cleared: nothing on the next one', async () => {
        const { options, store } = couponStore();
        store.off = true;
        const { result } = await held(couponCard, NET20, options);
        await voidedOffline(result);
        expectTold(result, 2400, offline);
        act(() => { result.current.newSale(); });
        act(() => { result.current.add(cap, traits); });
        await wait();
        expectTold(result, 600, null);
      });

      it('K11: an item added after the first message ends it: the later price is not told as the parked move', async () => {
        const { options, store } = couponStore();
        store.off = true;
        const { result } = await held(couponCard, NET20, options);
        await voidedOffline(result);
        expectTold(result, 2400, offline);
        store.off = false;
        act(() => { result.current.add(cap, traits); });
        await wait();
        expect(result.current.order.couponPricesStale).toBeUndefined();
        expectTold(result, 2880, null);
      });

      it('new cash taken while the store prices the coupon: nothing until it answers, then its total', async () => {
        const { options, store } = couponStore();
        let answer = () => {};
        store.hold = new Promise<void>((resolve) => { answer = resolve; });
        const { result } = await held(couponCard, NET20, options);
        act(() => { result.current.startTender('cash'); });
        endLeg(result);
        cash(result, 200);
        await wait();
        expectTold(result, 2400, null);
        await act(async () => { answer(); });
        await wait();
        expectTold(result, 2280, priced);
      });

      it.each([
        ['K1', declinedBesideCash, unpriced, async (result: Sale) => { endLeg(result, 1); }],
        ['K5', voidedOffline, offline, (result: Sale) => act(async () => { await result.current.repriceCoupons(); })],
      ] as const)('K12: %s in StrictMode, on a screen hidden and shown again: the same texts, and no render of its own', async (_row, start, first, settle) => {
        const { options, store } = couponStore();
        store.off = start === voidedOffline;
        const builder = build(NET, couponCard), settings = settingsOf(NET20), result = {} as Sale;
        const { id } = builder.getSnapshot();
        await writeOrderDraft(db.pos_drafts, builder.getSnapshot(), builder.getCashRoundingParts());
        let renders = 0;
        function Screen() {
          renders++;
          result.current = useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12, coupons: true }, drafts: db.pos_drafts, autosave: false, ...options });
          return null;
        }
        const tree = (mode: 'visible' | 'hidden') => <StrictMode><TaxProvider {...taxProviderProps(settings)}><Activity mode={mode}><Screen /></Activity></TaxProvider></StrictMode>;
        const { rerender } = render(tree('visible'));
        async function expectStill(totalMinor: number, error: string | null) {
          rerender(tree('hidden')); rerender(tree('visible'));
          await wait();
          expectTold(result, totalMinor, error);
          const before = renders;
          await wait();
          expect(renders).toBe(before);
        }
        expect(await resume(result, id)).toBeNull();
        await start(result);
        await expectStill(2400, first);
        store.off = false;
        await settle(result);
        await wait();
        await expectStill(2280, priced);
        expect(renders).toBeLessThan(80);
      });
    });

    it('K9: a cash rounding added during the hold is in the total before', async () => {
      const { result } = await held({ prices: [1001], fee: true, leg: cash5 }, NET20, { capabilities: { orderCreate: 12, cashRounding: true } });
      expectTold(result, 2381, null);
      act(() => { result.current.startTender('cash'); });
      act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 1880, rounding: nearest5 })).not.toBeNull(); });
      expectTold(result, 2380, null);
      endLeg(result);
      expectTold(result, 2401, told('€23.80', '€24.01'));
    });

    it('K13: a carried coupon parked stale is never priced again, so nothing is waited for', async () => {
      const order: Order = { ...paid(NET, { ...lineAndFee, coupon: 'carried', leg: cash5 }), couponPricesStale: true };
      await writeOrderDraft(db.pos_drafts, order);
      const { result } = renderSale(NET20);
      await expectOpened(result, order, await resume(result, order.id));
      endLeg(result);
      expectTold(result, 2280, told('€22.61', '€22.80'));
      expect(result.current.order.couponPricesStale).toBe(true);
    });

    it('K10: the total fell to what new cash already covers: no payment clears the message, and the receipt does not show it', async () => {
      const { result } = await held({ ...lineAndFee, leg: { ...pendingCard, amountMinor: 90 } }, { ...NET, ratePpm: 100000 });
      act(() => { result.current.startTender('cash'); });
      act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 2200 })).not.toBeNull(); });
      act(() => { expect(result.current.setTenderStatus(result.current.order.payments[0].id, 'failed')).toBe(true); });
      expectTold(result, 2200, told('€23.80', '€22.00'));
      expect(result.current.order.balanceDueMinor).toBe(0);
      await act(async () => { await result.current.complete(); });
      expect(result.current.stage.kind).toBe('receipt');
      expect(result.current.error).toBeNull();
    });

    it('E15: a fee of a store order on its saved rates, set to No tax and back, takes the rate of today (#3575)', async () => {
      const { result } = await held({ ...lockedOnly, leg: { ...lockedLeg, amountMinor: 500 } });
      const fee = result.current.order.fees![0].id;
      const edit = (taxStatus: 'none' | 'taxable') => act(() => { expect(result.current.updateFee(fee, { taxStatus })).toBeNull(); });
      edit('none');
      expect(result.current.order).toMatchObject({ taxMinor: 190, totalMinor: 2190 });
      edit('taxable');
      expect(result.current.order).toMatchObject({ taxMinor: 390, totalMinor: 2390, paidMinor: 500, balanceDueMinor: 1890 });
      expect(result.current.order.lineItems[0].taxLines[0].ratePpm).toBe(190000);
    });
  });
});
