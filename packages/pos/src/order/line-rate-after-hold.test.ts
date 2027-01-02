import { describe, expect, it } from 'vitest';
import type { TaxContext } from '../tax/types';
import { couponPricingBasis, createOrderBuilder, type OrderBuilder } from './order-builder';
import { restoreOrderDraft } from './order-drafts';
import type { Order, Payment } from './types';

// #3669: outside WooCommerce a product line taxed from its class follows today's rate once the payment that held the parked one ends.
const at = (ratePpm: number, extra: Partial<TaxContext> = {}): TaxContext =>
  ({ pricesIncludeTax: false, getTaxRatePpm: (taxClass) => taxClass === 'reduced' ? ratePpm : 0, ...extra });
const OLD = 100000, TODAY = 300000;
const paid = { method: 'cash', amountMinor: 500, status: 'captured' } as const;
type Extra = Partial<Parameters<OrderBuilder['addLine']>[0]>;
type RestoreOrderDraftOptions = Parameters<typeof restoreOrderDraft>[1];

function sale(taxContext: TaxContext, { line = {}, payments = [paid], exempt = false, edit }: {
  line?: Extra; payments?: Omit<Payment, 'id'>[]; exempt?: boolean; edit?: (builder: OrderBuilder) => void } = {}): Order {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext, allowReturnLines: true });
  builder.addLine({ productId: 'p1', name: 'Tea', taxClass: 'reduced', unitPrice: { amount: 2000, currency: 'EUR' }, ...line });
  builder.addFee({ name: 'Fee', amountMinor: 1000, taxStatus: 'none' });
  builder.addShipping({ name: 'Post', amountMinor: 500, taxClass: 'reduced' });
  edit?.(builder);
  if (exempt) builder.setTaxExempt(true);
  for (const payment of payments) builder.addPayment(payment);
  return stored(builder.getSnapshot());
}
const stored = (order: Order) => JSON.parse(JSON.stringify(order)) as Order;
const holds = (order: Order) => order.payments.some((p) => p.status === undefined || ['captured', 'pending', 'authorized'].includes(p.status));
const open = (saved: Order, taxContext: TaxContext, extra: Partial<RestoreOrderDraftOptions> = {}) =>
  restoreOrderDraft(saved, { currency: 'EUR', taxContext, keepTaxRates: holds(saved), ...extra });
const figures = (order: Order) => ({ taxMinor: order.taxMinor, totalMinor: order.totalMinor });
const rate = (order: Order, index = 0) => order.lineItems[index].taxLines.map((t) => t.ratePpm);
const lines = (order: Order) => order.lineItems.map(({ id: _id, discounts, ...line }) => ({ ...line, discounts: discounts.map(({ id: _discount, ...discount }) => discount) }));
const end = (builder: OrderBuilder, index = 0, status: 'voided' | 'failed' = 'voided') => {
  expect(builder.setPaymentStatus(builder.getSnapshot().payments[index].id, status)).toBe(true);
  return builder.getSnapshot();
};
/** The same sale without a payment, opened under `taxContext`. */
const unpaid = (from: TaxContext, taxContext: TaxContext, input: Parameters<typeof sale>[1] = {}, extra: Partial<RestoreOrderDraftOptions> = {}) =>
  open(sale(from, { ...input, payments: [] }), taxContext, extra).getSnapshot();

describe('a class line once the payment that held its parked rate has ended (#3669)', () => {
  it.each([
    { inclusive: true, figure: { taxMinor: 577, totalMinor: 3500 } },
    { inclusive: false, figure: { taxMinor: 750, totalMinor: 4250 } },
  ])('HRL1: takes today\'s rate at once, and again after it is parked and opened (prices include tax: $inclusive)', ({ inclusive, figure }) => {
    const [old, today] = [OLD, TODAY].map((ppm) => at(ppm, { pricesIncludeTax: inclusive }));
    const builder = open(sale(old), today);
    expect(rate(builder.getSnapshot())).toEqual([OLD]);
    const voided = end(builder);
    expect(rate(voided)).toEqual([TODAY]);
    expect(figures(voided)).toEqual(figure);
    expect(figures(open(stored(voided), today).getSnapshot())).toEqual(figure);
  });

  it('HRL2: while the payment holds, the line keeps its parked rate, its class and its figures, however often it is parked', () => {
    const saved = sale(at(OLD));
    const once = open(saved, at(TODAY)).getSnapshot(), twice = open(stored(once), at(TODAY)).getSnapshot();
    for (const order of [once, twice]) {
      expect(stored(order).lineItems).toEqual(saved.lineItems);
      expect(order.lineItems[0]).toMatchObject({ taxFromClass: true, taxClass: 'reduced' });
      expect(figures(order)).toEqual(figures(saved));
    }
    expect(rate(end(open(stored(twice), at(TODAY))))).toEqual([TODAY]);
  });

  it.each(['per_order', 'per_line_items', undefined] as const)('HRL3: gives the lines and figures of the same sale without a payment (rounding %s)', (granularity) => {
    const extra: Partial<TaxContext> = granularity ? { rounding: { granularity, mode: 'half_up' } } : {};
    const [old, today] = [at(OLD, extra), at(TODAY, extra)];
    const input = { line: { quantity: 3, unitPrice: { amount: 1999, currency: 'EUR' } }, edit: (builder: OrderBuilder) => {
      builder.applyLineDiscount(builder.getSnapshot().lineItems[0].id, { type: 'percentage', value: 10 });
      builder.addFee({ name: 'Service', amountMinor: 0, percent: 10, taxClass: 'reduced' });
      builder.applyOrderDiscount({ type: 'percentage', value: 5 });
    } };
    const voided = end(open(sale(old, input), today)), want = unpaid(old, today, input);
    expect(rate(voided)).toEqual([TODAY]);
    expect(lines(voided)).toEqual(lines(want));
    expect(figures(voided)).toEqual(figures(want));
  });

  it.each([{ custom: undefined }, { custom: true as const }])('HRL4: a line added with given rates keeps them (custom $custom)', ({ custom }) => {
    const voided = end(open(sale(at(OLD), { line: { custom, taxRates: [{ code: 'GIVEN', ratePpm: 50000 }] } }), at(TODAY)));
    expect(rate(voided)).toEqual([50000]);
    expect(voided.lineItems[0].taxLines[0].code).toBe('GIVEN');
    expect(voided.lineItems[0]).not.toHaveProperty('taxFromClass');
  });

  it('HRL5: with two payments the parked rate stays until the last one ends', () => {
    const builder = open(sale(at(OLD), { payments: [paid, { ...paid, amountMinor: 300 }] }), at(TODAY));
    expect(rate(end(builder))).toEqual([OLD]);
    expect(rate(end(builder, 1))).toEqual([TODAY]);
  });

  it('HRL6: a card payment in progress holds the parked rate until it fails', () => {
    const builder = open(sale(at(OLD), { payments: [{ method: 'external', amountMinor: 500, status: 'pending' }] }), at(TODAY));
    expect(rate(builder.getSnapshot())).toEqual([OLD]);
    expect(rate(end(builder, 0, 'failed'))).toEqual([TODAY]);
  });

  it('HRL7: a payment added later holds today\'s rate, never the parked one', () => {
    const builder = open(sale(at(OLD)), at(TODAY));
    end(builder);
    builder.addPayment(paid);
    expect(rate(builder.getSnapshot())).toEqual([TODAY]);
    const again = open(stored(builder.getSnapshot()), at(400000)).getSnapshot();
    expect(rate(again)).toEqual([TODAY]);
    expect(figures(again)).toEqual(figures(builder.getSnapshot()));
  });

  it('HRL8: a custom line taxed from its class follows too', () => {
    const input = { line: { custom: true as const } };
    const voided = end(open(sale(at(OLD), input), at(TODAY)));
    expect(voided.lineItems[0]).toMatchObject({ custom: true, taxClass: 'reduced', taxFromClass: true });
    expect(figures(voided)).toEqual(figures(unpaid(at(OLD), at(TODAY), input)));
  });

  it('HRL9: an untaxed line stays untaxed', () => {
    const voided = end(open(sale(at(OLD), { line: { taxStatus: 'none' } }), at(TODAY)));
    expect(rate(voided)).toEqual([0]);
    expect(figures(voided)).toEqual(figures(unpaid(at(OLD), at(TODAY), { line: { taxStatus: 'none' } })));
  });

  it('HRL10: a tax-exempt sale keeps its total, and its taxed copy follows', () => {
    const saved = sale(at(OLD), { exempt: true });
    const builder = open(saved, at(TODAY));
    expect(rate(builder.getSnapshot().exemptedFrom!)).toEqual([OLD]);
    const voided = end(builder);
    expect(figures(voided)).toEqual(figures(saved));
    expect(rate(voided.exemptedFrom!)).toEqual([TODAY]);
    builder.setTaxExempt(false);
    expect(figures(builder.getSnapshot())).toEqual({ taxMinor: 750, totalMinor: 4250 });
  });

  it('HRL11: a returned line follows as a sold one does', () => {
    const input = { edit: (builder: OrderBuilder) => {
      builder.addLine({ productId: 'p2', name: 'Cup', taxClass: 'reduced', unitPrice: { amount: 700, currency: 'EUR' }, quantity: -1 });
    } };
    const voided = end(open(sale(at(OLD), input), at(TODAY), { allowReturnLines: true }));
    const want = unpaid(at(OLD), at(TODAY), input, { allowReturnLines: true });
    expect([rate(voided), rate(voided, 1)]).toEqual([[TODAY], [TODAY]]);
    expect(lines(voided)).toEqual(lines(want));
    expect(figures(voided)).toEqual(figures(want));
  });

  it('HRL12: takes today\'s rate code with today\'s rate', () => {
    const code = (value: string) => ({ getTaxRateCode: () => value });
    const builder = open(sale(at(OLD, code('OLD'))), at(TODAY, code('NEW')));
    expect(builder.getSnapshot().lineItems[0].taxLines[0].code).toBe('OLD');
    expect(end(builder).lineItems[0].taxLines[0].code).toBe('NEW');
  });

  it('HRL13: a quantity changed after the payment ended is taxed at today\'s rate', () => {
    const builder = open(sale(at(OLD)), at(TODAY));
    const { lineItems: [line] } = end(builder);
    builder.updateQuantity(line.id, 2);
    expect(figures(builder.getSnapshot())).toEqual({ taxMinor: 1350, totalMinor: 6850 });
  });

  it('HRL14: an item scanned while the parked rate holds is its own line, and both end on today\'s rate', () => {
    const builder = open(sale(at(OLD)), at(TODAY));
    builder.addLine({ productId: 'p1', name: 'Tea', taxClass: 'reduced', unitPrice: { amount: 2000, currency: 'EUR' } });
    const held = builder.getSnapshot();
    expect([rate(held), rate(held, 1)]).toEqual([[OLD], [TODAY]]);
    const voided = end(builder);
    expect([rate(voided), rate(voided, 1)]).toEqual([[TODAY], [TODAY]]);
    expect(voided.taxMinor).toBe(1350);
  });

  it('HRL15: two lines of one product stay two lines', () => {
    const input = { edit: (builder: OrderBuilder) => {
      builder.addLine({ productId: 'p1', name: 'Tea', taxClass: 'reduced', unitPrice: { amount: 2000, currency: 'EUR' }, separate: true });
    } };
    const builder = open(sale(at(OLD), input), at(TODAY));
    expect(builder.getSnapshot().lineItems).toHaveLength(2);
    expect(end(builder).lineItems).toHaveLength(2);
  });

  it.each([{ today: TODAY, stale: true }, { today: OLD, stale: false }])('HRL16: a carried coupon is stale once the rate under it moved ($today: $stale), as on the same sale without a payment', ({ today, stale }) => {
    const input = { edit: (builder: OrderBuilder) => {
      const order = builder.getSnapshot();
      builder.setCoupons(['five'], { kind: 'store-priced', carried: true, basis: couponPricingBasis(order),
        priced: new Map([['five', { couponId: 'promo_1', lines: [{ lineId: order.lineItems[0].id, amountMinor: 100 }] }]]) });
    } };
    const builder = open(sale(at(OLD), input), at(today));
    expect(builder.getSnapshot().couponPricesStale ?? false).toBe(false);
    expect(end(builder).couponPricesStale ?? false).toBe(stale);
    expect(unpaid(at(OLD), at(today), input).couponPricesStale ?? false).toBe(stale);
  });

  it('HRL17: the order asked for without the payment has today\'s rate, and the sale itself keeps its parked one', () => {
    const builder = open(sale(at(OLD)), at(TODAY));
    const before = stored(builder.getSnapshot());
    const without = builder.snapshotWithout([before.payments[0].id]).order;
    expect([rate(without), figures(without)]).toEqual([[TODAY], { taxMinor: 750, totalMinor: 4250 }]);
    builder.setNote('asked'); // draws the sale again from what the builder holds
    const after = builder.getSnapshot();
    expect(stored(after).lineItems).toEqual(before.lineItems);
    expect(figures(after)).toEqual(figures(before));
  });

  it('HRL20: takes today\'s rate code when the rate itself is the same', () => {
    const code = (value: string) => ({ getTaxRateCode: () => value });
    const saved = sale(at(OLD, code('OLD')));
    const builder = open(saved, at(OLD, code('NEW')));
    expect(builder.getSnapshot().lineItems[0].taxLines[0].code).toBe('OLD');
    const voided = end(builder);
    expect(voided.lineItems[0].taxLines[0].code).toBe('NEW');
    expect(figures(voided)).toEqual(figures(saved));
  });

  it('HRL21: an item scanned right after the order was asked for without the payment does not join the held line', () => {
    const builder = open(sale(at(OLD)), at(TODAY));
    builder.snapshotWithout([builder.getSnapshot().payments[0].id]);
    builder.addLine({ productId: 'p1', name: 'Tea', taxClass: 'reduced', unitPrice: { amount: 2000, currency: 'EUR' } });
    const { lineItems } = builder.getSnapshot();
    expect(lineItems.map((line) => [line.quantity, line.taxLines.map((tax) => tax.ratePpm)])).toEqual([[1, [OLD]], [1, [TODAY]]]);
  });

  const rounded = (rounding?: TaxContext['rounding']) => (ppm: number, pricesIncludeTax = false) =>
    at(ppm, { pricesIncludeTax, ...(rounding ? { rounding } : {}) });
  const woo = (ppm: number) => at(0, { rounding: { granularity: 'woocommerce', roundAtSubtotal: false }, shippingTaxClass: 'reduced',
    getTaxRatePpm: () => { throw new Error('WooCommerce must use the rate list'); },
    getTaxRates: () => [{ id: 1, code: 'VAT', label: 'VAT', rate: (ppm / 10000).toFixed(4), priority: 1, compound: false, shipping: true }] });
  const settings = [
    ['no rounding given', rounded()], ['custom', rounded({ granularity: 'custom' })], ['per_order', rounded({ granularity: 'per_order', mode: 'half_up' })],
    ['per_line_items', rounded({ granularity: 'per_line_items', mode: 'half_up' })],
    ['per_rate_group_items', rounded({ granularity: 'per_rate_group_items', mode: 'half_up' })], ['woocommerce', woo],
  ] as const;
  const states = ['captured', 'pending', 'authorized'] as const;
  it.each(settings.filter(([setting]) => setting !== 'woocommerce').flatMap(([setting, make]) => states.map((status) => ({ setting, make, status }))))(
    'HRL19: with prices that include tax, only the tax split moves at the end of a $status payment ($setting)', ({ make, status }) => {
      const saved = sale(make(OLD, true), { payments: [{ ...paid, status }] });
      const builder = open(saved, make(TODAY, true)), held = stored(builder.getSnapshot());
      expect({ lines: held.lineItems, ...figures(held) }).toEqual({ lines: saved.lineItems, ...figures(saved) });
      expect(figures(held)).toEqual({ taxMinor: 227, totalMinor: 3500 });
      const ended = end(builder, 0, status === 'captured' ? 'voided' : 'failed');
      expect(rate(ended)).toEqual([TODAY]);
      expect(figures(ended)).toEqual({ taxMinor: 577, totalMinor: 3500 });
    });
  it.each(settings.flatMap(([setting, make]) => states.map((status) => ({ setting, make, status }))))(
    'HRL18: nothing moves while the payment is $status, and its end moves the line ($setting)', ({ make, status }) => {
      const saved = sale(make(OLD), { payments: [{ ...paid, status }] });
      const builder = open(saved, make(TODAY)), held = stored(builder.getSnapshot());
      expect({ lines: held.lineItems, fees: held.fees, shipping: held.shipping, ...figures(held) })
        .toEqual({ lines: saved.lineItems, fees: saved.fees, shipping: saved.shipping, ...figures(saved) });
      expect(figures(held)).toEqual({ taxMinor: 250, totalMinor: 3750 });
      const ended = end(builder, 0, status === 'captured' ? 'voided' : 'failed');
      expect(rate(ended)).toEqual([TODAY]);
      expect(figures(ended)).toEqual({ taxMinor: 750, totalMinor: 4250 });
    });
});
