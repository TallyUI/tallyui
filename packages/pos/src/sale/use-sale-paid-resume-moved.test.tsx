import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings, TaxRounding } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { couponPricingBasis, createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order, type Payment } from '../order';
import type { CashRoundingPart } from '../order/types';
import { posOrderCollection } from '../pos-order';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { PARKED_SALE_SETTINGS_CHANGED, saleLogger, useSale } from './use-sale';

// #3203 item 2: a parked sale that holds money opens at the total and tax it was parked with, or not at all.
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
  leg?: Leg | null; rounding?: Pick<CashRoundingPart, 'kind' | 'minor'>; storeOrder?: Order['storeOrder'];
}
/** A sale of 10.00 with, as asked, a fee and shipping of 10.00 and a store-priced coupon worth 1.00, as it is parked in `shop`. */
function build(shop: Shop, { prices = [1000], untaxedLine, fee, shipping, coupon, exempt, leg = { method: 'cash' }, rounding, storeOrder }: Parked = {}) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settingsOf(shop))), ...(storeOrder ? { storeOrder } : {}) });
  const [lineId] = prices.map((amount, index) => builder.addLine({ productId: `p${index}`, variantId: `v${index}`, name: 'Shirt',
    ...(untaxedLine ? { taxStatus: 'none' as const } : {}), unitPrice: { amount, currency: 'EUR' } }));
  if (fee) builder.addFee({ name: 'Wrapping', amountMinor: 1000, taxStatus: 'taxable' });
  if (shipping) builder.addShipping({ name: 'Post', amountMinor: 1000, taxStatus: 'taxable' });
  if (coupon) builder.setCoupons(['save'], { kind: 'store-priced', ...(coupon === 'carried' ? { carried: true as const } : {}), basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  if (exempt) builder.setTaxExempt(true);
  if (leg) builder.addPayment({ ...leg, amountMinor: leg.amountMinor ?? builder.getSnapshot().totalMinor + (rounding?.minor ?? 0), takenAt: at }, rounding);
  return builder;
}
const paid = (shop: Shop, sale?: Parked): Order => build(shop, sale).getSnapshot();
const figures = ({ subtotalMinor, discountMinor, taxMinor, totalMinor, paidMinor, balanceDueMinor, changeDueMinor }: Order) =>
  ({ subtotalMinor, discountMinor, taxMinor, totalMinor, paidMinor, balanceDueMinor, changeDueMinor });
/** T8's sale: no coupon, a line and a fee, 23.80 in all with prices without tax and 21.90 once the fee's price includes it. */
const lineAndFee: Parked = { fee: true };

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

  function renderSale(shop: Shop, options: Options = {}) {
    const settings = settingsOf(shop);
    return renderHook(() => useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12, coupons: true },
      drafts: db.pos_drafts, onSaleCompleted: async (sold: unknown) => { await db.pos_orders.insert(sold); }, ...options }),
    { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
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
});
