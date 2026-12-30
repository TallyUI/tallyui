import { describe, expect, it, vi } from 'vitest';
import type { woocommerceCoupons } from '@tallyui/core';
import type { TaxContext, WooRate } from '../tax/types';
import { createOrderBuilder, type OrderBuilder, type OrderCouponContext } from './order-builder';
import { restoreOrderDraft } from './order-drafts';
import type { Order } from './types';

// ADR-092, 30 Dec 2026: after a custom line's tax edit the order is what it would have been with the new tax from the start.
type Tax = { taxClass?: string; taxStatus?: 'none' };
type Patch = Parameters<OrderBuilder['updateLine']>[1];
interface Row {
  name: string; inclusive?: true; currency?: string; amount?: number; quantity?: number; from?: Tax; to: Tax; patch: Patch;
  /** What else the sale has, added before the edit. */
  rest?: (builder: OrderBuilder) => void;
}
const plain = (inclusive = false, standard = 100000, reduced = 50000): TaxContext => ({ pricesIncludeTax: inclusive,
  getTaxRatePpm: (taxClass) => taxClass === 'reduced' ? reduced : standard,
  getTaxRateCode: (taxClass) => taxClass === 'reduced' ? 'VAT-R' : 'VAT-S' });
const wooRate = (id: number, code: string, ppm: number): WooRate =>
  ({ id, code, label: code, rate: (ppm / 10000).toFixed(4), priority: 1, compound: false, shipping: true });
const woo = (inclusive = false, standard = 100000, reduced = 50000): TaxContext => ({ pricesIncludeTax: inclusive,
  rounding: { granularity: 'woocommerce', roundAtSubtotal: false }, taxClassSlugs: ['standard', 'reduced'], shippingTaxClass: 'inherit',
  getTaxRatePpm: () => { throw new Error('WooCommerce must use the rate list'); },
  getTaxRates: (taxClass) => [taxClass === 'reduced' ? wooRate(2, 'VAT-R', reduced) : wooRate(1, 'VAT-S', standard)] });
const contexts = [{ context: 'plain', make: plain }, { context: 'WooCommerce', make: woo }];
const tenPercent: woocommerceCoupons.CouponDiscountConfig = { discount_type: 'percent', amount: '10', limit_usage_to_x_items: null,
  product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false };
const couponContext: OrderCouponContext = { configs: new Map([['ten', tenPercent]]), couponIds: new Map([['ten', '303']]),
  productCategories: new Map(), calcDiscountsSequentially: false };

const toReduced = { to: { taxClass: 'reduced' }, patch: { taxClass: 'reduced' } };
const toNone = { to: { taxStatus: 'none' }, patch: { taxStatus: 'none' } } satisfies Pick<Row, 'to' | 'patch'>;
const rows: (Row & { taxMinor: number; totalMinor: number })[] = [
  { name: '1 standard to reduced', ...toReduced, taxMinor: 50, totalMinor: 1050 },
  { name: '2 standard to no tax', ...toNone, taxMinor: 0, totalMinor: 1000 },
  { name: '3 no tax to standard', from: { taxStatus: 'none' }, to: {}, patch: { taxStatus: 'taxable' }, taxMinor: 100, totalMinor: 1100 },
  { name: '4 inclusive, to reduced', inclusive: true, amount: 1100, ...toReduced, taxMinor: 52, totalMinor: 1100 },
  { name: '5 inclusive, to no tax', inclusive: true, amount: 1100, ...toNone, taxMinor: 0, totalMinor: 1100 },
  { name: '6 two with a line discount', quantity: 2, ...toReduced, taxMinor: 90, totalMinor: 1890,
    rest: (builder) => { builder.applyLineDiscount('a', { type: 'percentage', value: 10 }); } },
  { name: '7 a product beside it and an order discount', ...toNone, taxMinor: 0, totalMinor: 3870, rest: (builder) => {
    builder.addLine({ id: 'b', productId: '7', name: 'B', unitPrice: { amount: 3000, currency: 'EUR' } });
    builder.applyOrderDiscount({ type: 'percentage', value: 10 });
  } },
  { name: '8 JPY', currency: 'JPY', ...toReduced, taxMinor: 50, totalMinor: 1050 },
  { name: '9 KWD', currency: 'KWD', amount: 1234, ...toReduced, taxMinor: 62, totalMinor: 1296 },
];
const wooRows: Row[] = [
  { name: '10 inherited shipping', ...toReduced, rest: (builder) => { builder.addShipping({ name: 'Post', amountMinor: 500 }); } },
  { name: '11 a coupon', ...toReduced, rest: (builder) => { builder.setCoupons(['ten']); } },
];

function build(row: Row, taxContext: TaxContext, tax: Tax) {
  const currency = row.currency ?? 'EUR';
  const builder = createOrderBuilder({ currency, taxContext, couponContext });
  builder.addLine({ id: 'a', productId: 'custom:1', custom: true, name: 'A', ...tax, quantity: row.quantity, unitPrice: { amount: row.amount ?? 1000, currency } });
  row.rest?.(builder);
  return builder;
}
function edited(row: Row, taxContext: TaxContext) {
  const builder = build(row, taxContext, row.from ?? {});
  builder.updateLine('a', row.patch);
  return builder.getSnapshot();
}
/** The whole order without its minted ids and times. */
const minted = new Set(['id', 'discountId', 'createdAt', 'updatedAt']);
const whole = (order: Order) => JSON.parse(JSON.stringify(order, (key, value: unknown) => minted.has(key) ? undefined : value)) as unknown;
const lineOf = (builder: OrderBuilder) => builder.getSnapshot().lineItems[0];
const money = ({ subtotalMinor, taxMinor, totalMinor }: Order) => ({ subtotalMinor, taxMinor, totalMinor });
/** Asserts the edit throws, and that the order and its subscribers saw nothing. */
function refuses(builder: OrderBuilder, patch: Patch, message: string) {
  const before = structuredClone(builder.getSnapshot()), emit = vi.fn(), subscription = builder.order$.subscribe(emit);
  emit.mockClear();
  expect(() => builder.updateLine('a', patch)).toThrow(new RangeError(message));
  expect(builder.getSnapshot()).toStrictEqual(before);
  expect(emit).not.toHaveBeenCalled();
  subscription.unsubscribe();
}

describe.each(contexts)('updateLine on a custom line\'s tax, $context', ({ make }) => {
  it.each(rows)('LT1 row $name: the line\'s tax and the total are the table\'s', (row) => {
    const order = edited(row, make(row.inclusive));
    expect(Math.round(Number(order.lineItems[0].taxMicros) / 1e6)).toBe(row.taxMinor);
    expect(order.totalMinor).toBe(row.totalMinor);
  });

  it.each(rows)('LT2 row $name: the whole order is the one built with the new tax', (row) => {
    const taxContext = make(row.inclusive);
    expect(whole(edited(row, taxContext))).toStrictEqual(whole(build(row, taxContext, row.to).getSnapshot()));
  });

  it('LT3 row 12: a name edit keeps the saved rate; a class change then takes today\'s', () => {
    const paid = build({ name: '', ...toReduced }, make(false, 200000, 70000), { taxClass: 'reduced' });
    paid.addPayment({ method: 'cash', amountMinor: 500, reference: 'Cash', status: 'captured' });
    const saved = JSON.parse(JSON.stringify(paid.getSnapshot())) as Order;
    const builder = restoreOrderDraft(saved, { currency: 'EUR', taxContext: make(), keepTaxRates: true });
    builder.updateLine('a', { name: 'Renamed', taxClass: 'reduced', taxStatus: 'taxable' });
    expect(lineOf(builder)).toMatchObject({ name: 'Renamed', taxLines: [{ ratePpm: 70000 }] });
    expect(builder.getSnapshot()).toMatchObject({ taxMinor: 70, totalMinor: 1070 });
    builder.updateLine('a', { taxClass: null });
    expect(lineOf(builder)).not.toHaveProperty('taxClass');
    expect(lineOf(builder)).toMatchObject({ taxLines: [{ code: 'VAT-S', ratePpm: 100000 }] });
    expect(lineOf(builder).taxFromClass).toBe(make === plain ? true : undefined);
    expect(builder.getSnapshot()).toMatchObject({ taxMinor: 100, totalMinor: 1100 });
  });

  it.each<Patch>([{ taxStatus: 'taxable' }, { taxClass: null }, { virtual: false }, { downloadable: true }])('LT4 row 14: a product line refuses %j', (patch) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: make() });
    builder.addLine({ id: 'a', productId: '7', name: 'B', unitPrice: { amount: 1000, currency: 'EUR' } });
    refuses(builder, { name: 'Other', ...patch }, 'Only a custom line has its tax, virtual or downloadable edited');
  });

  it('LT5: a new tax with an empty name changes nothing', () => {
    refuses(build({ name: '', ...toReduced }, make(), {}), { taxClass: 'reduced', taxStatus: 'none', virtual: true, name: ' ' }, 'A line needs a name');
  });

  it.each(['virtual', 'downloadable'] as const)('LT6: %s is set, then its key is gone; no total moves', (fact) => {
    const builder = build({ name: '', ...toReduced }, make(), {}), before = money(builder.getSnapshot());
    builder.updateLine('a', { [fact]: true });
    expect(lineOf(builder)[fact]).toBe(true);
    expect(money(builder.getSnapshot())).toStrictEqual(before);
    builder.updateLine('a', { [fact]: false });
    expect(fact in lineOf(builder)).toBe(false);
    expect(money(builder.getSnapshot())).toStrictEqual(before);
  });
});

it.each(wooRows)('LT2 row $name, WooCommerce: the whole order is the one built with the new tax', (row) => {
  const order = edited(row, woo()), old = build(row, woo(), {}).getSnapshot();
  expect(whole(order)).toStrictEqual(whole(build(row, woo(), row.to).getSnapshot()));
  expect(order.taxMinor).toBeLessThan(old.taxMinor);
  if (row.name.startsWith('11')) expect(order.coupons).toMatchObject([{ code: 'ten', discountMinor: 100 }]);
  else expect(order.shipping![0].taxMicros).not.toBe(old.shipping![0].taxMicros);
});
