// @vitest-environment node
import type { ServerCapabilities } from '@tallyui/core';
import { payloadBoundErrors, payloadShapeErrors, precheckCommand } from '@tallyui/core/server';
import { expect, it } from 'vitest';
import { couponPricingBasis, createOrderBuilder } from '../order/order-builder';
import { lineGrossMinor } from '../order/quantity';
import { netDiscountMinor, toOrderCreateEnvelope, toOrderUpdateEnvelope, UnsupportedOrderVersionError } from './command';
import { extrasNotSent } from './extras-delivery';
import { finalizeOrder } from './finalize';
import type { PosOrder } from './types';

const checkId = 'chk_019fe2c4';
const both = { virtual: true, downloadable: true } as const;
const supported = { orderCreate: Array.from({ length: 16 }, (_, index) => index + 1), register: [1] };
const envelope = (order: PosOrder, maxVersion?: number, customLineFacts?: ServerCapabilities['customLineFacts']) =>
  toOrderCreateEnvelope(order, 'device', 1, { maxVersion, customLineFacts });

function sale({ whole = false, facts, coupon = false, cashierCheckId }: {
  whole?: boolean; facts?: ServerCapabilities['customLineFacts']; coupon?: boolean; cashierCheckId?: string;
} = {}) {
  const builder = createOrderBuilder({ currency: 'EUR', allowDecimalQuantity: true,
    taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => whole ? 190000 : 0 } });
  const lineId = builder.addLine({ productId: 'coffee', name: 'Coffee', quantity: whole ? 1 : 1.5, unitPrice: { amount: 333, currency: 'EUR' } });
  if (!whole || facts) builder.addLine({ productId: facts ? 'custom:label' : 'beans', name: 'Label', quantity: whole ? 1 : 0.000001,
    unitPrice: { amount: 1000, currency: 'EUR' }, ...(facts ? { custom: true, ...facts } : {}) });
  if (coupon) builder.setCoupons(['ten'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['ten', { couponId: 'promo', lines: [{ lineId, amountMinor: 10 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: whole || coupon ? builder.getSnapshot().totalMinor : 500 });
  let nextId = 0;
  return finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 16, decimalQuantity: 1 }, cashierCheckId,
    now: new Date('2026-12-15T10:00:00Z'), newId: () => `id-${++nextId}` });
}

function refuses(order: PosOrder, maxVersion?: number) {
  const build = () => envelope(order, maxVersion);
  expect(build).toThrow(UnsupportedOrderVersionError);
  expect(build).toThrow(expect.objectContaining({ needed: 16, ...(maxVersion === undefined ? {} : { supported: maxVersion }) }));
}

it.each([checkId, undefined])('E1 keeps the v15-cap bytes with both facts and check id %s', cashierCheckId => {
  const order = sale({ whole: true, facts: both, cashierCheckId });
  const sent = envelope(order, 16, both);
  expect(sent.version).toBe(cashierCheckId ? 15 : 14);
  expect(JSON.stringify(sent)).toBe(JSON.stringify(envelope(order, 15, both)));
});

it('E2 keeps whole catalogue, store-priced coupon, carried coupon and unlisted fact bytes', () => {
  const priced = sale({ whole: true, coupon: true });
  const carried = { ...priced, coupons: priced.coupons!.map(coupon => ({ ...coupon, carried: true as const })) };
  for (const order of [sale({ whole: true }), priced, carried, sale({ whole: true, facts: { virtual: true } })]) {
    expect(JSON.stringify(envelope(order, 16))).toBe(JSON.stringify(envelope(order, 15)));
  }
});

it('E3 sends the stored quantities and whole minor-unit figures at 16', () => {
  const sent = envelope(sale(), 16);
  expect(sent.version).toBe(16);
  expect(sent.payload.lines.map(line => line.quantity)).toEqual([1.5, 0.000001]);
  expect(sent.payload.display!.lines.map(line => line.amountMinor)).toEqual([500, 0]);
  expect(sent.payload.totalMinor).toBe(500);
  expect(sent.payload.payments.map(payment => payment.amountMinor)).toEqual([500]);
  expect(sent.payload).not.toHaveProperty('cashierCheckId');
  expect(precheckCommand(sent, supported)).toBeUndefined();
  expect(payloadShapeErrors(sent.payload)).toEqual([]);
  expect(payloadBoundErrors(sent.payload)).toEqual([]);
});

it('E4 sends the check id with a fractional quantity', () => {
  const sent = envelope(sale({ cashierCheckId: checkId }), 16);
  expect(sent).toMatchObject({ version: 16, payload: { cashierCheckId: checkId } });
  expect(precheckCommand(sent, supported)).toBeUndefined();
});

it.each([15, 14, 3])('E5 refuses a fractional sale at cap %i', cap => refuses(sale(), cap));
it('E6 refuses a fractional sale with no cap', () => {
  const { sentVersion: _sent, ...order } = sale();
  refuses(order);
});
it('E7a sends a WooCommerce coupon on a fractional sale at 16 with code-only coupons, which a /tally/v1 server refuses', () => {
  const builder = createOrderBuilder({ currency: 'USD', allowDecimalQuantity: true,
    taxContext: { pricesIncludeTax: false, rounding: { granularity: 'woocommerce', roundAtSubtotal: false },
      getTaxRatePpm: () => { throw new Error('WooCommerce must use the rate list'); },
      getTaxRates: () => [{ id: 1, code: 'rate-1', label: 'Rate 1', rate: '10.0000', priority: 1, compound: false, shipping: true }] },
    couponContext: { configs: new Map([['ten', { discount_type: 'percent', amount: '10', limit_usage_to_x_items: null,
      product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false }]]),
      couponIds: new Map([['ten', '303']]), productCategories: new Map(), calcDiscountsSequentially: false } });
  builder.addLine({ productId: 'coffee', name: 'Coffee', quantity: 1.5, unitPrice: { amount: 333, currency: 'USD' } });
  builder.setCoupons(['ten']);
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  let nextId = 0;
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 16, decimalQuantity: 1 },
    now: new Date('2026-12-16T10:00:00Z'), newId: () => `id-${++nextId}` });
  const sent = envelope(order, 16);
  expect(sent.version).toBe(16);
  expect(sent.payload.coupons).toMatchObject([{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }]);
  expect(sent.payload.totalMinor).toBe(495);
  expect(sent.payload.display!.coupons).toEqual([{ code: 'ten', amountMinor: 50 }]);
  // The WooCommerce transport posts codes and never calls precheckCommand (desk ruling 16 Dec 2026); a /tally/v1 server still requires lines.
  expect(precheckCommand(sent, supported)).toMatchObject({ id: sent.id, status: 'rejected',
    error: { code: 'invalid_payload', message: 'version 9 requires coupons[].lines' } });
  expect(payloadShapeErrors(sent.payload)).toEqual([]);
  expect(payloadBoundErrors(sent.payload)).toEqual([]);
});

it("E7b sends a carried coupon's line shares on a fractional sale at 16", () => {
  const order = sale({ coupon: true });
  const sent = envelope({ ...order, coupons: order.coupons!.map(coupon => ({ ...coupon, carried: true as const })) }, 16);
  expect(sent.version).toBe(16);
  expect(sent.payload.coupons).toBeUndefined();
  expect(sent.payload.lines[0].discountMinor).toBe(10);
  expect(sent.payload.discountMinor).toBe(10);
});

it.each([false, true])('E7c refuses a fractional coupon sale at cap 15 (carried: %s)', carried => {
  const order = sale({ coupon: true });
  refuses(carried ? { ...order, coupons: order.coupons!.map(coupon => ({ ...coupon, carried: true as const })) } : order, 15);
});

it('E7d accepts a store-priced coupon with line shares at 16 on a /tally/v1 server', () => {
  const order = sale({ coupon: true });
  const sent = envelope(order, 16);
  const { lineId, discountMinor, discountTaxMinor } = order.coupons![0].lines![0];
  expect(sent.version).toBe(16);
  expect(sent.payload.coupons![0].lines).toEqual([{ clientLineId: lineId, discountMinor, discountTaxMinor }]);
  expect(precheckCommand(sent, supported)).toBeUndefined();
});

const virtual = { virtual: true } as const;
it('E8 sends a listed fact with a fractional sale', () => {
  const sent = envelope(sale({ facts: virtual }), 16, virtual);
  expect(sent.version).toBe(16);
  expect(sent.payload.lines[1].custom?.virtual).toBe(true);
});
it('E9 sends identical bytes without the fact listing', () => {
  const order = sale({ facts: virtual });
  expect(JSON.stringify(envelope(order, 16))).toBe(JSON.stringify(envelope(order, 16, virtual)));
});
it('E10 resends the same facts after storing sentVersion 16', () => {
  const order = sale({ facts: virtual });
  expect(envelope({ ...order, sentVersion: 16 }, 16)).toStrictEqual(envelope(order, 16, virtual));
});
it('E11 refuses a fractional sale without figures', () => {
  const { display: _display, taxByRate: _taxByRate, ...bare } = sale();
  refuses(bare, 16);
});
it('E12 sends a fractional order update with createVersion 16', () => {
  const order = { ...sale(), storeOrderId: 'store', baseRevision: 'rev' };
  const { payload } = toOrderUpdateEnvelope(order, 'device', 1, { maxVersion: 16 });
  expect(payload.createVersion).toBe(16);
  expect(payload.lines.map(line => line.quantity)).toEqual(order.lines.map(line => line.quantity));
});
it('E13 computes the inclusive net discount from rounded gross in both branches', () => {
  const order = sale(), gross = lineGrossMinor(333, 1.5);
  expect(gross).toBe(500);
  const line = { ...order.lines[0], taxInclusive: true, discountMinor: 50, netMinor: gross - 50,
    taxLines: [{ ratePpm: 200000, taxMicros: '75000000', compound: true }] };
  const expected = Math.round(gross / 1.2 - (gross - 50) / 1.2);
  expect(netDiscountMinor(line, order)).toBe(expected);
  expect(netDiscountMinor(line, { ...order, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false } })).toBe(expected);
});
it.each([3, 5, 8])('E14 asks for 16 first even with a custom line and tax address at cap %i', cap => {
  refuses({ ...sale({ facts: virtual }), taxAddress: 'billing', customer: { billing: { country: 'US' } } }, cap);
});

// #3317: 16 is the version of the fractional quantity, so it does not say that 12's extras or 14's facts went.
const none = { taxIds: false, taxIdsRemoval: false, meta: false, skuLineIds: [], virtualLineIds: [], downloadableLineIds: [] };
const removal: Partial<PosOrder> = { customer: { id: '42', taxIdSource: 'sale' } };
/** A 1.5-quantity sale; 'code' is a WooCommerce coupon, without line shares, and 'lines' a store-priced one. */
function couponSale(coupons: Array<'code' | 'lines' | 'carried'>, overrides: Partial<PosOrder> = {}): PosOrder {
  const order = sale({ coupon: coupons.length > 0 }), { lines, ...coupon } = order.coupons?.[0] ?? { code: '', couponId: '', discountMinor: 0, discountTaxMinor: 0 };
  return { ...order, ...(coupons.length ? { coupons: coupons.map((kind, i) => ({ ...coupon, code: `ten${i}`,
    ...(kind === 'code' ? {} : { lines }), ...(kind === 'carried' ? { carried: true as const } : {}) })) } : {}), ...overrides };
}
/** Every other extra and fact: a typed list, meta, an edited SKU, a virtual and a downloadable custom line. */
function withExtras(order: PosOrder): PosOrder {
  const [coffee, beans] = order.lines, custom = { name: 'Label', taxStatus: 'taxable' as const };
  return { ...order, customer: { id: '42', taxIds: [{ type: 'eu_vat', value: 'DE1' }], taxIdSource: 'sale' }, meta: [{ key: 'gift', value: 'yes' }],
    lines: [{ ...coffee, sku: 'EDIT', catalogueSku: 'COFFEE' }, { ...beans, custom: { ...custom, virtual: true } },
      { ...beans, id: 'line-download', custom: { ...custom, downloadable: true } }] };
}
/** The order as the outbox stores it once sent: its `sentVersion` is the envelope's own version. */
function sentAt16(order: PosOrder) {
  const { version, payload } = envelope(order, 16);
  expect(version).toBe(16);
  return { payload, notSent: extrasNotSent({ ...order, sentVersion: version }) };
}

it.each([['V1 a code-only coupon', ['code']], ['V4 one coupon with lines and one without', ['lines', 'code']],
  ['V4 one coupon without lines and one with', ['code', 'lines']]] as const)('%s: neither the removal nor the other extras go, and all are reported', (_name, coupons) => {
  const removed = sentAt16(couponSale([...coupons], removal));
  expect(removed.payload.customer).not.toHaveProperty('taxIds');
  expect(removed.notSent).toEqual({ ...none, taxIdsRemoval: true });
  const order = withExtras(couponSale([...coupons])), { payload, notSent } = sentAt16(order); // V2
  expect(payload.customer).not.toHaveProperty('taxIds');
  expect(payload).not.toHaveProperty('meta');
  expect(payload.lines[0]).not.toHaveProperty('sku');
  expect(payload.lines[1].custom).not.toHaveProperty('virtual');
  expect(payload.lines[2].custom).not.toHaveProperty('downloadable');
  expect(notSent).toEqual({ taxIds: true, taxIdsRemoval: false, meta: true, skuLineIds: [order.lines[0].id],
    virtualLineIds: [order.lines[1].id], downloadableLineIds: ['line-download'] });
});

it.each([['V3 no coupon', []], ['V3 a coupon with lines', ['lines']], ['V5 a carried coupon with lines', ['carried']]] as const)(
  '%s: the payload carries the removal and the other extras, and nothing is reported', (_name, coupons) => {
    const removed = sentAt16(couponSale([...coupons], removal));
    expect(removed.payload.customer?.taxIds).toEqual([]);
    expect(removed.notSent).toEqual(none);
    const { payload, notSent } = sentAt16(withExtras(couponSale([...coupons])));
    expect(payload).toMatchObject({ customer: { taxIds: [{ type: 'eu_vat', value: 'DE1' }] }, meta: [{ key: 'gift', value: 'yes' }],
      lines: [{ sku: 'EDIT' }, { custom: { virtual: true } }, { custom: { downloadable: true } }] });
    expect(notSent).toEqual(none);
  });

it('V5 a carried coupon does not count, whatever it holds: it is never sent as a coupon', () => {
  const { lines: _lines, ...coupon } = couponSale(['carried']).coupons![0];
  expect(extrasNotSent({ ...couponSale([], removal), coupons: [coupon], sentVersion: 16 })).toEqual(none);
});

it('V9 a sale with a code-only coupon that is not sent yet reports nothing', () => {
  expect(extrasNotSent({ ...withExtras(couponSale(['code'])), sentVersion: undefined })).toEqual(none);
  expect(extrasNotSent({ ...couponSale(['code'], removal), sentVersion: undefined })).toEqual(none);
});
