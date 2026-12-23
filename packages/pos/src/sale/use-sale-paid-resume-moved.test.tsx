import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney, MoneyFormatProvider, type StoreSettings, type TaxRounding } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { couponPricingBasis, createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order, type Payment } from '../order';
import type { CashRoundingPart } from '../order/types';
import { posOrderCollection } from '../pos-order';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import { COUPONS_UNSUPPORTED } from './discount-codes';
import { CUSTOMER_RETAX_REFUSED, PARKED_SALE_SETTINGS_CHANGED, saleLogger, TAX_EXEMPT_REMOVED, useSale } from './use-sale';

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
  async function expectOpened(result: Sale, order: Order, answer: unknown) {
    expect(answer).toBeNull();
    expect(result.current.order.id).toBe(order.id);
    expect(figures(result.current.order)).toEqual(figures(order));
    expect(result.current.order.payments).toEqual(order.payments);
    expect(result.current.error).toBeNull();
    expect(await stored(order.id)).toBeUndefined();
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

  it('T11: a card payment in motion and no other: refused like cash', async () => {
    const { order } = await refusedRow(NET, GROSS, { ...lineAndFee, leg: pendingCard }, [2380, 380], [2190, 350]);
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
    expect(await stored(order.id)).toBeUndefined();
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
    /** The sale opened at `today`'s [total, tax] with its payments as parked, and its draft is gone. */
    async function expectMovedOpen(result: Sale, order: Order, [totalMinor, taxMinor]: readonly [number, number]) {
      expect(result.current.order).toMatchObject({ id: order.id, totalMinor, taxMinor });
      expect(result.current.order.payments).toEqual(order.payments);
      expect(await stored(order.id)).toBeUndefined();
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

    it.each([
      ['L8: a captured', { method: 'cash', amountMinor: 1880 }],
      ['L9: a pending', { ...pendingCard, amountMinor: 1880 }],
      ['L10: an authorized', { ...pendingCard, status: 'authorized', amountMinor: 1880 }],
    ] as const)('%s till payment beside the locked one: refused', async (_row, also) => {
      const { order } = await refusedRow(NET, GROSS, { ...lockedOnly, leg: { ...lockedLeg, amountMinor: 500 }, also }, [2380, 380], [2190, 350]);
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

  it('L7: an authorized card payment and no other: refused', async () => {
    await refusedRow(NET, GROSS, { ...lineAndFee, leg: { ...pendingCard, status: 'authorized' } }, [2380, 380], [2190, 350]);
  });
});
