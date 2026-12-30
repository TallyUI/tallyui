import { describe, expect, it, vi } from 'vitest';
import type { woocommerceCoupons } from '@tallyui/core';
import type { TaxContext, WooRate } from '../tax/types';
import { createOrderBuilder, type OrderBuilder, type OrderCouponContext } from './order-builder';
import { draftKeeps, restoreOrderDraft } from './order-drafts';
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

  // A builder-level case: useSale refuses this edit, since the sale has an unlocked payment (LT7).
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

// A WooCommerce store order with the store's own payment on it, parked and resumed on its saved rates: a product of 20.00 at reduced,
// custom lines of 10.00 and shipping of 10.00, which keeps its saved rate only while the class it inherits is unchanged.
interface HeldRow {
  name: string; product?: false; customs?: Tax[]; taxStatus?: 'none'; shippingTaxClass?: string; after?: TaxContext;
  act: (builder: OrderBuilder) => void; taxMinor: number; totalMinor: number; shippingPpm: number[];
}
const custom = (id: string, tax: Tax = {}) => ({ id, productId: `custom:${id}`, custom: true as const, name: id, ...tax, unitPrice: { amount: 1000, currency: 'EUR' } });
const reduce = (builder: OrderBuilder) => builder.updateLine('a', { taxClass: 'reduced' });
const reduceAndBack = (builder: OrderBuilder) => { reduce(builder); builder.updateLine('a', { taxClass: null }); };
const moved = woo(false, 200000, 70000);
const heldRows: HeldRow[] = [
  { name: 'S1 custom to reduced', act: reduce, taxMinor: 200, totalMinor: 4200, shippingPpm: [50000] },
  { name: 'S2 the custom line removed', act: (builder) => builder.removeItem('a'), taxMinor: 150, totalMinor: 3150, shippingPpm: [50000] },
  { name: 'S3 a standard custom line added', customs: [], act: (builder) => { builder.addLine(custom('a')); }, taxMinor: 300, totalMinor: 4300, shippingPpm: [100000] },
  { name: 'S4 to reduced and back', act: reduceAndBack, taxMinor: 300, totalMinor: 4300, shippingPpm: [100000] },
  { name: 'S5 new rates, to reduced', after: moved, act: reduce, taxMinor: 240, totalMinor: 4240, shippingPpm: [70000] },
  { name: 'S6 new rates, to reduced and back', after: moved, act: reduceAndBack, taxMinor: 400, totalMinor: 4400, shippingPpm: [100000] },
  { name: 'S7 new rates, another standard line stays', customs: [{}, {}], after: moved, act: reduce, taxMinor: 370, totalMinor: 5370, shippingPpm: [100000] },
  { name: 'S8 no tax to standard', product: false, customs: [{ taxStatus: 'none' }], act: (builder) => builder.updateLine('a', { taxStatus: 'taxable' }),
    taxMinor: 200, totalMinor: 2200, shippingPpm: [100000] },
  { name: 'S9 new rates, shipping not inherited', shippingTaxClass: 'reduced', after: moved, act: reduce, taxMinor: 220, totalMinor: 4220, shippingPpm: [50000] },
  { name: 'S10 untaxed shipping', taxStatus: 'none', act: reduce, taxMinor: 150, totalMinor: 4150, shippingPpm: [] },
];
/** Parks the sale through JSON and resumes it on its saved rates, which leaves the total as it was. */
function parkAndResume(builder: OrderBuilder, taxContext: TaxContext) {
  const saved = JSON.parse(JSON.stringify(builder.getSnapshot())) as Order;
  const resumed = restoreOrderDraft(saved, { currency: 'EUR', taxContext, ...draftKeeps(saved) });
  expect(money(resumed.getSnapshot())).toStrictEqual(money(saved));
  return resumed;
}
function heldSale({ product, customs = [{}], taxStatus, shippingTaxClass = 'inherit', after = woo() }: HeldRow) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { ...woo(), shippingTaxClass } });
  if (product !== false) builder.addLine({ id: 'p', productId: '7', name: 'P', taxClass: 'reduced', unitPrice: { amount: 2000, currency: 'EUR' } });
  customs.forEach((tax, index) => builder.addLine(custom('ab'[index], tax)));
  builder.addShipping({ name: 'Post', amountMinor: 1000, ...(taxStatus ? { taxStatus } : {}) });
  builder.addPayment({ method: 'external', amountMinor: 1000, reference: 'Cash', storePaymentId: 'p1', locked: true, status: 'captured' });
  return parkAndResume(builder, { ...after, shippingTaxClass });
}

it.each(heldRows)('LT17 $name: shipping\'s rate, the tax and the total are the table\'s', (row) => {
  const builder = heldSale(row);
  row.act(builder);
  const order = builder.getSnapshot();
  expect(order.shipping![0].taxLines.map((tax) => tax.ratePpm)).toStrictEqual(row.shippingPpm);
  expect(order).toMatchObject({ taxMinor: row.taxMinor, totalMinor: row.totalMinor });
});

it('LT18: after S1, a second park and resume keeps the new total', () => {
  const builder = heldSale(heldRows[0]);
  reduce(builder);
  expect(parkAndResume(builder, woo()).getSnapshot()).toMatchObject({ taxMinor: 200, totalMinor: 4200 });
});
