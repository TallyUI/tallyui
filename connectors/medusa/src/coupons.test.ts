import { describe, expect, it } from 'vitest';
import { medusaCoupons } from './coupons';
import { toMedusaStoreOrder } from './orders';
import fixture from './orders.fixture.json';
import couponsFixture from './orders-coupons.fixture.json';

describe('Medusa promotion adjustments', () => {
  it('order #306 (EUR, tax-exclusive)', () => {
    const order = couponsFixture.orders[0]!;
    expect(medusaCoupons([...order.items, ...order.shipping_methods], 'EUR')).toStrictEqual([
      { code: 'TLYCPN-PCT10', discountMinor: 200, discountTaxMinor: 38 },
      { code: 'TLYCPN-EUR-FIX3', discountMinor: 600, discountTaxMinor: 114 },
      { code: 'TLYCPN-EUR-FIX50', discountMinor: 1000, discountTaxMinor: 190 },
    ]);
  });

  it('order #308 (USD, tax-inclusive)', () => {
    const order = couponsFixture.orders[1]!;
    expect(medusaCoupons([...order.items, ...order.shipping_methods], 'USD')).toStrictEqual([
      { code: 'TLYCPN-PCT10', discountMinor: 423, discountTaxMinor: 27 },
      { code: 'TLYCPN-USD-FIX3', discountMinor: 545, discountTaxMinor: 55 },
      { code: 'TLYCPN-USD-FIX50', discountMinor: 1364, discountTaxMinor: 136 },
    ]);
  });

  it('sums', () => {
    for (const raw of [fixture.list.body.orders[0], ...couponsFixture.orders]) {
      const order = toMedusaStoreOrder(raw);
      expect(order.coupons.reduce((sum, coupon) => sum + coupon.discountMinor, 0)).toBe(order.discountMinor);
      expect(order.coupons.reduce((sum, coupon) => sum + coupon.discountTaxMinor, 0)).toBe(order.discountTaxMinor);
    }
  });

  it('no adjustments', () => {
    expect(medusaCoupons([{ adjustments: [] }, {}], 'EUR')).toStrictEqual([]);
  });

  it('shipping adjustment', () => {
    const item = { discount_total: 0, discount_tax_total: 0, adjustments: [] };
    const shipping = { discount_total: 5.95, discount_tax_total: 0.95, adjustments: [{ code: 'FREESHIP', amount: 5, is_tax_inclusive: false }] };
    const expected = [{ code: 'FREESHIP', discountMinor: 500, discountTaxMinor: 95 }];
    expect(medusaCoupons([item, shipping], 'EUR')).toStrictEqual(expected);
    const raw = fixture.list.body.orders[0]!;
    expect(toMedusaStoreOrder({
      ...raw, discount_total: shipping.discount_total, discount_tax_total: shipping.discount_tax_total,
      items: [{ ...raw.items[0], ...item }], shipping_methods: [{ ...raw.shipping_methods[0], ...shipping }],
    }).coupons).toStrictEqual(expected);
  });

  it('uncoded adjustment', () => {
    expect(medusaCoupons([{
      discount_total: 11.9, discount_tax_total: 1.9,
      adjustments: [{ code: 'SAVE5', amount: 5, is_tax_inclusive: false }, { amount: 5, is_tax_inclusive: false }],
    }], 'EUR')).toStrictEqual([{ code: 'SAVE5', discountMinor: 500, discountTaxMinor: 95 }]);
  });

  it('awards a tied remainder to the first code, ahead of the uncoded bucket', () => {
    expect(medusaCoupons([{
      discount_total: 0.015, discount_tax_total: 0.005,
      adjustments: [{ amount: 1 }, { code: 'FIRST', amount: 1 }, { code: 'SECOND', amount: 1 }],
    }], 'EUR')).toStrictEqual([
      { code: 'FIRST', discountMinor: 1, discountTaxMinor: 0 },
      { code: 'SECOND', discountMinor: 0, discountTaxMinor: 1 },
    ]);
  });

  it('a non-number amount throws', () => {
    expect(() => medusaCoupons([{
      discount_total: 5, discount_tax_total: 0, adjustments: [{ code: 'SAVE5', amount: '5' }],
    }], 'EUR')).toThrow();
  });
});
