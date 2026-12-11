import { expect, it } from 'vitest';
import { roundMicrosToMinor, taxMicros } from '../tax/exact';
import type { TaxContext } from '../tax/types';
import { couponPricingBasis, createOrderBuilder, displayLineTotalMinor, isLiveLeg, type KeptCouponContext, type OrderBuilder } from './order-builder';
import type { DisplayLine, Order } from './types';

const store = (pricesIncludeTax: boolean, ratePpm = 200000): TaxContext => ({ getTaxRatePpm: () => ratePpm, pricesIncludeTax });
const woo = (pricesIncludeTax: boolean, roundAtSubtotal = false): TaxContext => ({
  pricesIncludeTax, rounding: { granularity: 'woocommerce', roundAtSubtotal },
  getTaxRatePpm: () => { throw new Error('WooCommerce must use the rate list'); },
  getTaxRates: () => [{ id: 1, code: 'rate-1', label: 'Rate 1', rate: '20.0000', priority: 1, compound: false, shipping: true }],
});
const make = (taxContext: TaxContext) => createOrderBuilder({ currency: 'EUR', taxContext });
function add(builder: OrderBuilder, amount: number, productId = 'p', quantity = 1, taxInclusive?: boolean) {
  return builder.addLine({ productId, name: productId, unitPrice: { amount, currency: 'EUR', taxInclusive }, quantity });
}
const afterRows = (line: DisplayLine) => line.amountMinor - line.discounts.reduce((sum, row) => sum + row.amountMinor, 0);

it('R1 no discount: Total equals Subtotal', () => {
  const builder = make(store(false));
  const lineId = add(builder, 1000, 'p', 3);
  const order = builder.getSnapshot();
  expect(order.display.lines[0].amountMinor).toBe(3000);
  expect(displayLineTotalMinor(order, lineId)).toBe(order.display.lines[0].amountMinor);
});

it.each([
  { name: 'R2 line and order discounts: Total is after both, and the lines sum to subtotal − discount', inclusive: false },
  { name: 'R3 inclusive store: the same relations hold', inclusive: true },
])('$name', ({ inclusive }) => {
  const builder = make(store(inclusive));
  const first = add(builder, 1000, 'a'), second = add(builder, 450, 'b');
  builder.applyLineDiscount(first, { type: 'percentage', value: 10 });
  builder.applyOrderDiscount({ type: 'fixed', value: 150 });
  const order = builder.getSnapshot();
  const firstTotal = displayLineTotalMinor(order, first), secondTotal = displayLineTotalMinor(order, second);
  expect(firstTotal).toBe(afterRows(order.display.lines[0]) - 100);
  expect(secondTotal).toBe(afterRows(order.display.lines[1]) - 50);
  expect(firstTotal + secondTotal).toBe(order.display.subtotalMinor - order.display.discountMinor);
});

it('R4 converted line: Total is its remaining converted on its own, in both display modes', () => {
  for (const inclusive of [false, true]) {
    const builder = make(store(inclusive, 190000));
    const first = add(builder, 1000, 'a', 3, true), second = add(builder, 1000, 'b', 1, false);
    const order = builder.getSnapshot();
    const [gross, net] = order.lineItems.map((line) => line.netMinor);
    expect(displayLineTotalMinor(order, first)).toBe(inclusive ? gross : gross - roundMicrosToMinor(taxMicros(gross, 190000, true)));
    expect(displayLineTotalMinor(order, second)).toBe(inclusive ? net + roundMicrosToMinor(taxMicros(net, 190000, false)) : net);
  }
});

it('R5 store-priced coupon: Total is after the coupon', () => {
  const builder = make(store(false));
  const lineId = add(builder, 1000);
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 300 }] }]]) });
  const order = builder.getSnapshot();
  const total = displayLineTotalMinor(order, lineId);
  expect(total).toBe(order.lineItems[0].netMinor);
  expect(total).toBeLessThan(afterRows(order.display.lines[0]));
});

it("R6 Woo exclusive with a coupon: Total is Woo's own line net", () => {
  const builder = make(woo(false));
  add(builder, 1000, 'p1');
  add(builder, 500, 'p2');
  builder.setCoupons(['fixed3'], { configs: new Map([['fixed3', { discount_type: 'fixed_cart', amount: '3', limit_usage_to_x_items: null,
    product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false }]]),
    couponIds: new Map([['fixed3', '301']]), productCategories: new Map(), calcDiscountsSequentially: false });
  const order = builder.getSnapshot();
  expect(order.coupons![0].discountMinor).toBe(300);
  for (const line of order.lineItems) expect(displayLineTotalMinor(order, line.id)).toBe(line.netMinor);
});

it("R7 Woo inclusive: Total is Woo's own line gross", () => {
  const builder = make(woo(true));
  const lineId = add(builder, 1200);
  builder.applyLineDiscount(lineId, { type: 'percentage', value: 10 });
  const order = builder.getSnapshot();
  expect(displayLineTotalMinor(order, lineId)).toBe(order.lineItems[0].totalMinor);
});

it("R8 Woo residue cent: Subtotal carries the residue, Total keeps Woo's own line figure", () => {
  let sawResidue = false;
  for (const inclusive of [false, true]) for (const roundAtSubtotal of [false, true]) {
    for (let amount = 1; amount <= 30; amount++) for (let quantity = 1; quantity <= 3; quantity++) {
      const builder = make(woo(inclusive, roundAtSubtotal));
      add(builder, amount, 'a', quantity, !inclusive);
      const last = add(builder, amount, 'b', quantity, !inclusive);
      const order = builder.getSnapshot();
      const own = order.lineItems.map((line) => inclusive ? line.totalMinor! : line.netMinor);
      const residue = order.display.subtotalMinor - own.reduce((sum, figure) => sum + figure, 0);
      const total = displayLineTotalMinor(order, last);
      expect(total).toBe(own.at(-1));
      expect(afterRows(order.display.lines.at(-1)!) - total).toBe(residue);
      if (residue !== 0) sawResidue = true;
    }
  }
  expect(sawResidue).toBe(true);
});

it('R9 return line: Total is the display amount', () => {
  const builder = make(store(false));
  const lineId = add(builder, -300);
  const order = builder.getSnapshot();
  expect(displayLineTotalMinor(order, lineId)).toBe(order.display.lines[0].amountMinor);
});

it('R10 tax-exempt order: Total is the untaxed net', () => {
  const builder = make(store(false));
  const lineId = add(builder, 1000);
  builder.applyLineDiscount(lineId, { type: 'percentage', value: 10 });
  builder.setTaxExempt(true);
  const order = builder.getSnapshot();
  const total = displayLineTotalMinor(order, lineId);
  expect(total).toBe(order.lineItems[0].netMinor);
  expect(total).toBe(afterRows(order.display.lines[0]));
});

it('R11 unknown line id throws', () => {
  const order = make(store(false)).getSnapshot();
  expect(() => displayLineTotalMinor(order, 'missing-line')).toThrow(new Error('No line missing-line in the order'));
});

function paidSale(amountMinor = 100) {
  const taxContext: TaxContext = { ...store(false), rounding: { granularity: 'per_order', mode: 'half_away_from_zero' } };
  const builder = createOrderBuilder({ currency: 'GBP', taxContext });
  const line = builder.addLine({ id: 'line-1', productId: '10', name: 'Shirt', unitPrice: { amount: 1000, currency: 'GBP' } });
  builder.setCoupons(['a'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['a', { couponId: 'id-a', lines: [{ lineId: line, amountMinor }] }]]) });
  const leg = builder.addPayment({ method: 'cash', amountMinor: 500 });
  return { builder, line, leg, parked: builder.getSnapshot() };
}

function kept(parked: Order, overrides: Partial<KeptCouponContext> = {}): KeptCouponContext {
  return { kind: 'kept', coupons: parked.coupons!, displayRows: parked.display.coupons!.map(({ amountMinor }) => amountMinor),
    lines: new Map(parked.lineItems.map((li) => [li.id, li])),
    basis: couponPricingBasis(parked), linesBasis: couponPricingBasis({ ...parked, customer: null }),
    legIds: parked.payments.filter(isLiveLeg).map(({ id }) => id), ...overrides };
}

it("R12 kept coupon figures: Total is the kept settled line, not the builder's own pricing", () => {
  const { builder, line, leg } = paidSale(100);
  const other = paidSale(250).parked;
  builder.setCoupons(['a'], kept(other, { legIds: [leg] }));
  const order = builder.getSnapshot();
  expect(displayLineTotalMinor(order, line)).toBe(750);
  expect(displayLineTotalMinor(order, line)).toBe(displayLineTotalMinor(other, line));
  expect(order.display.lines[0].amountMinor).toBe(1000);
});
