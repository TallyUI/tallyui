import { expect, it } from 'vitest';
import type { TaxContext } from '../tax/types';
import { couponPricingBasis, createOrderBuilder, displayLineOriginalMinor, displayLineTotalMinor, type OrderBuilder } from './order-builder';

const store = (pricesIncludeTax: boolean): TaxContext => ({ pricesIncludeTax, getTaxRatePpm: () => 200000 });
const woo = (pricesIncludeTax: boolean, roundAtSubtotal = false): TaxContext => ({
  ...store(pricesIncludeTax), rounding: { granularity: 'woocommerce', roundAtSubtotal },
  getTaxRates: () => [{ id: 1, code: 'rate-1', label: 'Rate 1', rate: '20.0000', priority: 1, compound: false, shipping: true }],
});
const make = (taxContext: TaxContext) => createOrderBuilder({ currency: 'EUR', taxContext });
function add(builder: OrderBuilder, amount: number, productId = '1', taxInclusive?: boolean) {
  return builder.addLine({ productId, name: productId, unitPrice: { amount, currency: 'EUR', taxInclusive } });
}
function replayCoupon(builder: OrderBuilder) {
  builder.setCoupons(['save'], { configs: new Map([['save', { discount_type: 'fixed_product', amount: '1', limit_usage_to_x_items: null,
    product_ids: [1], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false }]]),
    couponIds: new Map([['save', '301']]), productCategories: new Map(), calcDiscountsSequentially: false });
}

it('P1: no discount in either tax mode', () => {
  for (const inclusive of [false, true]) {
    const builder = make(store(inclusive));
    const id = add(builder, 1000);
    expect(displayLineOriginalMinor(builder.getSnapshot(), id)).toBeUndefined();
  }
});

it('P2: a 10% line discount shows the original display amount', () => {
  const builder = make(store(false));
  const id = add(builder, 1000);
  builder.applyLineDiscount(id, { type: 'percentage', value: 10 });
  const order = builder.getSnapshot();
  expect(displayLineOriginalMinor(order, id)).toBe(order.display.lines[0].amountMinor);
});

it('P3: both lines show their originals for a shared order discount alone', () => {
  const builder = make(store(false));
  const first = add(builder, 1000), second = add(builder, 500, '2');
  builder.applyOrderDiscount({ type: 'fixed', value: 150 });
  const order = builder.getSnapshot();
  expect(displayLineOriginalMinor(order, first)).toBe(order.display.lines[0].amountMinor);
  expect(displayLineOriginalMinor(order, second)).toBe(order.display.lines[1].amountMinor);
});

it('P4: only the line covered by a store-priced coupon shows its original', () => {
  const builder = make(store(false));
  const first = add(builder, 1000), second = add(builder, 500, '2');
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: first, amountMinor: 300 }] }]]) });
  const order = builder.getSnapshot();
  expect(displayLineOriginalMinor(order, first)).toBe(order.display.lines[0].amountMinor);
  expect(displayLineOriginalMinor(order, second)).toBeUndefined();
});

it.each([
  { name: 'P5: WooCommerce prices include tax', inclusive: true },
  { name: 'P6: WooCommerce prices exclude tax', inclusive: false },
])('$name, only the product covered by the replayed coupon shows its original', ({ inclusive }) => {
  const builder = make(woo(inclusive));
  const first = add(builder, 1200), second = add(builder, 600, '2');
  replayCoupon(builder);
  const order = builder.getSnapshot();
  expect(displayLineOriginalMinor(order, first)).toBe(order.display.lines[0].amountMinor);
  expect(displayLineOriginalMinor(order, second)).toBeUndefined();
});

it('P7: a converted line carrying a positive residue cent has no discount', () => {
  for (let amount = 1; amount <= 30; amount++) {
    const builder = make(store(false));
    const first = add(builder, amount, '1', true);
    add(builder, amount, '2', true);
    const order = builder.getSnapshot();
    const total = displayLineTotalMinor(order, first);
    if (order.display.lines[0].amountMinor <= total) continue;
    expect(order.display.lines[0].amountMinor).toBe(total + 1);
    expect(displayLineOriginalMinor(order, first)).toBeUndefined();
    return;
  }
  throw new Error('No positive display residue on a converted line');
});

it('P8: the last WooCommerce line carries a positive residue cent while only the first has a coupon', () => {
  for (let amount = 121; amount <= 150; amount++) {
    const builder = make(woo(false, true));
    const first = add(builder, amount, '1', true);
    const last = add(builder, amount, '2', true);
    replayCoupon(builder);
    const order = builder.getSnapshot();
    const total = displayLineTotalMinor(order, last);
    if (order.display.lines[1].amountMinor <= total) continue;
    expect(displayLineOriginalMinor(order, first)).toBe(order.display.lines[0].amountMinor);
    expect(order.display.lines[1].amountMinor).toBe(total + 1);
    expect(displayLineOriginalMinor(order, last)).toBeUndefined();
    return;
  }
  throw new Error('No positive WooCommerce display residue on the last line');
});

it('P9: a negative-priced return never shows an original', () => {
  const builder = make(store(false));
  const id = add(builder, -300);
  const order = builder.getSnapshot();
  expect(displayLineOriginalMinor(order, id)).toBeUndefined();
  // The builder caps returns at zero. Exercise the return guard even with a settlement below the sold amount.
  const returned = { ...order, lineItems: [{ ...order.lineItems[0], netMinor: -350 }] };
  expect(displayLineOriginalMinor(returned, id)).toBeUndefined();
});

it('P10: selling below the catalogue regular price alone does not discount the total', () => {
  const builder = make(store(false));
  const id = builder.addLine({ productId: '1', name: 'Shirt', unitPrice: { amount: 900, currency: 'EUR' }, regularUnitPriceMinor: 1000 });
  expect(displayLineOriginalMinor(builder.getSnapshot(), id)).toBeUndefined();
});

it('P11: a 100% line discount shows the original above zero', () => {
  const builder = make(store(false));
  const id = add(builder, 1000);
  builder.applyLineDiscount(id, { type: 'percentage', value: 100 });
  const order = builder.getSnapshot();
  expect(displayLineTotalMinor(order, id)).toBe(0);
  expect(displayLineOriginalMinor(order, id)).toBe(order.display.lines[0].amountMinor);
});

it('P12: an unknown id throws the same error as displayLineTotalMinor', () => {
  const order = make(store(false)).getSnapshot();
  const error = new Error('No line missing-line in the order');
  expect(() => displayLineTotalMinor(order, 'missing-line')).toThrow(error);
  expect(() => displayLineOriginalMinor(order, 'missing-line')).toThrow(error);
});
