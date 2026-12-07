// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { expect, it } from 'vitest';
import type { CustomerAddress, woocommerceTax } from '@tallyui/core';
import { payloadBoundErrors, payloadShapeErrors, precheckCommand } from '@tallyui/core/server';
import { couponPricingBasis, createOrderBuilder } from '../order/order-builder';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import type { PosOrder } from './types';

const supported = { orderCreate: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], register: [1], orderUpdate: [1] };
const usAddresses = {
  billing: { firstName: 'Ann', lastName: 'Lee', address1: '1 Main St', city: 'Albany', state: 'NY', postcode: '12207', country: 'US',
    phone: '555-0100', email: 'billing@example.com', company: '' },
  shipping: { firstName: 'Ann', city: 'Portland', state: 'OR', postcode: '97201', country: 'US' } };
const billingLocation: woocommerceTax.ResolvedTaxLocation = { taxBasedOn: 'billing', addressUsed: 'billing',
  location: { country: 'US', state: 'NY', city: 'Albany', postcode: '12207' } };
function saleV8({ coupons = false, note = '', taxLocation = billingLocation as woocommerceTax.ResolvedTaxLocation | null } = {}) {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: {
    pricesIncludeTax: false, rounding: { granularity: 'woocommerce', roundAtSubtotal: false }, getTaxRatePpm: () => 40000,
    getTaxRates: () => [{ id: 2, code: 'US-NY-TAX-1', label: 'Tax', rate: '4.0000', priority: 1, compound: false, shipping: true }],
  }, couponContext: {
    configs: new Map([['ten', { discount_type: 'percent', amount: '10', limit_usage_to_x_items: null,
      product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false }]]),
    couponIds: new Map([['ten', '303']]), productCategories: new Map(), calcDiscountsSequentially: false,
  } });
  builder.addLine({ productId: '1', name: 'Item', unitPrice: { amount: 800, currency: 'USD' }, regularUnitPriceMinor: 1000 });
  builder.addFee({ name: 'Bag', amountMinor: 20 });
  builder.addShipping({ name: 'Delivery', amountMinor: 300, taxClass: 'standard', methodId: 'flat_rate' });
  if (coupons) builder.setCoupons(['ten']);
  builder.setAddresses(usAddresses, 'entered');
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  if (note) builder.setNote(note);
  let nextId = 0;
  return finalizeOrder(builder.getSnapshot(), {
    now: new Date('2026-11-11T10:00:00.000Z'), newId: () => `019f6d2e-7800-7000-8000-${String(++nextId).padStart(12, '0')}`,
    capabilities: { orderCreate: 8 }, registerId: 'register_golden', cashierRef: 'cashier_golden',
    ...(taxLocation ? { taxLocation } : {}),
  });
}

const billing: CustomerAddress = { firstName: 'Ann', lastName: 'Lee', company: '', address1: '1 State St', city: 'Albany', state: 'NY',
  postcode: '12207', country: 'US', phone: '+1 518 555 0100', email: 'ann@example.com' };
const shipping: CustomerAddress = { firstName: 'Ann', lastName: 'Lee', address1: '9 River Rd', city: 'Troy', state: 'NY', postcode: '12180', country: 'US' };
type Coupon = 'none' | 'store' | 'woo';

function saleV11({ addresses = { billing, shipping } as { billing?: CustomerAddress; shipping?: CustomerAddress }, taxed = false,
  coupon = 'none' as Coupon, methodId = undefined as string | undefined, note = '' } = {}) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: {
    pricesIncludeTax: true, getTaxRatePpm: () => 190000, rounding: coupon === 'woo' ? { granularity: 'woocommerce', roundAtSubtotal: false }
      : { granularity: 'per_order', mode: 'half_away_from_zero' },
    getTaxRates: () => [{ id: 1, code: 'VAT', label: 'VAT', rate: '19.0000', priority: 1, compound: false, shipping: true }],
  }, couponContext: coupon === 'woo' ? {
    configs: new Map([['c', { discount_type: 'percent', amount: '10', limit_usage_to_x_items: null,
      product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false }]]),
    couponIds: new Map([['c', '303']]), productCategories: new Map(), calcDiscountsSequentially: false,
  } : undefined });
  const lineId = builder.addLine({ productId: 'p', name: 'p', unitPrice: { amount: 1190, currency: 'EUR' } });
  builder.applyLineDiscount(lineId, { type: 'percentage', value: 10 });
  builder.setAddresses(addresses, 'entered');
  if (note) builder.setNote(note);
  if (coupon === 'woo') builder.setCoupons(['c']);
  if (coupon === 'store') builder.setCoupons(['c'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['c', { couponId: 'promo_1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor, ...(methodId ? { methodId } : {}) });
  let nextId = 0;
  const order = finalizeOrder(builder.getSnapshot(), {
    now: new Date('2026-11-19T10:00:00.000Z'), newId: () => `019f8f66-7800-7000-8000-${String(++nextId).padStart(12, '0')}`,
    capabilities: { orderCreate: 11 },
    ...(taxed ? { taxLocation: { taxBasedOn: 'billing', addressUsed: 'billing', location: { country: 'US', state: 'NY', city: 'Albany', postcode: '12207' } } as const } : {}),
  });
  if (order.display!.lines[0].discounts[0]) order.display!.lines[0].discounts[0].discountId = 'discount_line';
  return order;
}
const envelope = (order: PosOrder, maxVersion: number) => toOrderCreateEnvelope(order, 'device_golden', 1, { maxVersion });

function checkGolden(sent: ReturnType<typeof envelope>, version: number) {
  const fixture = (suffix: string) => fileURLToPath(new URL(`./__fixtures__/order-create-v${version}${suffix}.json`, import.meta.url));
  const fixturePath = fixture('-guest');
  const { customerId: _id, email: _email, ...addresses } = JSON.parse(readFileSync(fixture(''), 'utf8')).payload.customer;
  expect(sent.version).toBe(version);
  expect(sent.payload.customer).toStrictEqual(addresses);
  expect(payloadShapeErrors(sent.payload)).toEqual([]);
  expect(payloadBoundErrors(sent.payload)).toEqual([]);
  expect(precheckCommand(sent, supported)).toBeUndefined();
  expect(JSON.stringify(sent, null, 2) + '\n').toBe(readFileSync(fixturePath, 'utf8'));
}

it('GV8 (row 4): a guest sale taxed on its billing address matches order-create-v8-guest.json byte for byte and passes the server checks', () => {
  const sent = envelope(saleV8(), 8);
  expect(sent.payload.taxAddress).toBe('billing');
  checkGolden(sent, 8);
});

it('GV10 (row 4, base): a guest sale with addresses and no taxAddress at cap 10 sends customer null', () => {
  const order = saleV8({ taxLocation: null });
  expect(order.customer).toHaveProperty('billing');
  const sent = envelope(order, 10);
  expect(sent.payload).not.toHaveProperty('taxAddress');
  expect(sent.payload.customer).toBeNull();
});

it('GV11 (row 5): a guest sale with addresses and no taxAddress at cap 11 matches order-create-v11-guest.json byte for byte and passes the server checks', () => {
  const sent = envelope(saleV11(), 11);
  expect(sent.payload).not.toHaveProperty('taxAddress');
  checkGolden(sent, 11);
});

it('GV-coupon (cross-cutting): at cap 11 a guest sale whose coupons have no lines drops the addresses and sends customer null', () => {
  const order = saleV11({ coupon: 'woo' });
  expect(order.coupons![0]).not.toHaveProperty('lines');
  expect(order.customer).toHaveProperty('shipping');
  const sent = envelope(order, 11);
  expect(sent.version).toBe(6);
  expect(sent.payload.customer).toBeNull();
  expect(sent).toStrictEqual(envelope(order, 10));
});

it("GF (D1): finalize stores a guest's addresses as customer with no id, name or email, and a guest with none as customer null", () => {
  const addresses = { billing: { country: 'GB' }, shipping: { city: 'York' } };
  expect(saleV11({ addresses }).customer).toStrictEqual(addresses);
  expect(saleV11({ addresses: {} }).customer).toBeNull();
});

it("GF2 (rows 15–16): finalize stores the entered addresses, not the customer's own, on a customer sale", () => {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: '1', name: 'Item', unitPrice: { amount: 800, currency: 'USD' } });
  builder.setCustomer({ id: '42', name: 'Ann', email: 'ann@example.com', billing, shipping });
  const entered = { shipping: { country: 'NZ' } };
  builder.setAddresses(entered, 'entered');
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  expect(finalizeOrder(builder.getSnapshot()).customer).toStrictEqual({ id: '42', name: 'Ann', email: 'ann@example.com', ...entered });
});
