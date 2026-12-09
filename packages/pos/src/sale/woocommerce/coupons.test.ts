import { describe, expect, it } from 'vitest';
import { createOrderBuilder } from '../../order';
import type { woocommerceCoupons } from '@tallyui/core';
import type { SaleDiscountState } from '../discount-codes';
import { couponLineItems, couponRefusal, couponRefusalDetailed, type SaleCoupon } from './coupons';
import { createDiscountCodes } from './discount-codes';

describe('couponRefusal', () => {
  it.each([
    ['already_applied', 'Coupon ten is already applied'],
    ['expired', 'Coupon ten has expired'],
    ['usage_limit_reached', 'Coupon ten has reached its usage limit'],
    ['usage_limit_reached_for_customer', 'This customer has used coupon ten as often as it allows'],
    ['minimum_spend_not_met', 'Coupon ten needs a spend of at least 25.00'],
    ['maximum_spend_exceeded', 'Coupon ten allows a spend of at most 25.00'],
    ['individual_use', 'Coupon ten cannot be used with other coupons'],
    ['individual_use_conflict', 'Coupon solo cannot be used with other coupons'],
    ['email_required', 'Coupon ten needs a customer with an email address'],
    ['email_not_allowed', "This customer's email address cannot use coupon ten"],
    ['not_applicable_to_cart', 'Coupon ten does not apply to anything in this sale'],
  ] as const)('%s', (code, message) => {
    expect(couponRefusal('ten', { code, params: { amount: '25.00', code: 'solo' } })).toBe(message);
  });
});

describe('couponLineItems', () => {
  const builder = createOrderBuilder({ currency: 'GBP', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: '10', name: 'Shirt', unitPrice: { amount: 1250, currency: 'GBP' }, quantity: 2 });
  const line = builder.getSnapshot().lineItems[0];

  it('uses major units, preserves input indices, copies categories and marks only sale prices', () => {
    const categories = new Map([[10, [{ id: 7 }]], [0, [{ id: 9 }]]]);
    const lines = [
      { ...line, regularUnitPriceMinor: 1500 },
      { ...line, unitPriceMinor: -100 },
      { ...line, custom: true as const, regularUnitPriceMinor: 1250 },
      { ...line, regularUnitPriceMinor: 1000 },
      line,
    ];
    expect(couponLineItems(lines, 'GBP', categories)).toEqual([
      { product_id: 10, quantity: 2, price: 12.5, subtotal: '25.00', total: '25.00', categories: [{ id: 7 }], on_sale: true, lineIndex: 0 },
      { product_id: 0, quantity: 2, price: 12.5, subtotal: '25.00', total: '25.00', categories: [{ id: 9 }], on_sale: false, lineIndex: 2 },
      { product_id: 10, quantity: 2, price: 12.5, subtotal: '25.00', total: '25.00', categories: [{ id: 7 }], on_sale: false, lineIndex: 3 },
      { product_id: 10, quantity: 2, price: 12.5, subtotal: '25.00', total: '25.00', categories: [{ id: 7 }], on_sale: false, lineIndex: 4 },
    ]);
    expect(couponLineItems(lines, 'GBP', categories)[0].categories).not.toBe(categories.get(10));
  });

  it.each(['custom:1', '-1', '1.5', '9007199254740992'])('maps unsafe product id %s to zero', (productId) => {
    expect(couponLineItems([{ ...line, productId }], 'GBP', new Map())[0]).toMatchObject({ product_id: 0, categories: [] });
  });
});

// ADR-102 slice 2b2: the Woo discount codes' refusals carry the validator's code and params beside couponRefusal's English.
describe('createDiscountCodes coded refusals', () => {
  const wooCoupon = (code = 'ten', extra: Partial<SaleCoupon> = {}): SaleCoupon => ({ id: 101, code, discount_type: 'percent', amount: '10', ...extra });
  function sale(accepted: [string, SaleCoupon][] = [], email?: string): SaleDiscountState<SaleCoupon> {
    const builder = createOrderBuilder({ currency: 'GBP', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    builder.addLine({ productId: '10', name: 'Shirt', unitPrice: { amount: 1250, currency: 'GBP' }, quantity: 2 });
    if (email !== undefined) builder.setCustomer({ id: '', name: 'Guest', email });
    return { order: builder.getSnapshot(), accepted: new Map(accepted), categories: new Map(), settings: {} };
  }

  it('P1: find on an unknown code gives the coded not_found refusal, with the English unchanged', async () => {
    const codes = createDiscountCodes({ find: async () => null, productCategories: async () => new Map() });
    expect(await codes.find('x', sale())).toEqual({ refusal: 'Coupon x does not exist', code: 'not_found', params: { code: 'x' } });
  });

  it('find on an applied code gives the coded already_applied refusal', async () => {
    const codes = createDiscountCodes({ find: async () => wooCoupon(), productCategories: async () => new Map() });
    expect(await codes.find('ten', sale([['ten', wooCoupon()]]))).toEqual(
      { refusal: 'Coupon ten is already applied', code: 'already_applied', params: { code: 'ten' } });
  });

  const solo = wooCoupon('solo', { id: 102, individual_use: true }), other = wooCoupon('other', { id: 103 });
  it.each<[woocommerceCoupons.CouponRejection, Partial<SaleCoupon>, [string, SaleCoupon][], string | undefined]>([
    [{ code: 'already_applied' }, {}, [['ten', wooCoupon()]], undefined],
    [{ code: 'expired' }, { date_expires_gmt: '2000-01-01T00:00:00' }, [], undefined],
    [{ code: 'usage_limit_reached' }, { usage_limit: 1, usage_count: 1 }, [], undefined],
    [{ code: 'usage_limit_reached_for_customer' }, { usage_limit_per_user: 1, used_by: ['buyer@example.com'] }, [], 'buyer@example.com'],
    [{ code: 'minimum_spend_not_met', params: { amount: '50.00' } }, { minimum_amount: '50.00' }, [], undefined],
    [{ code: 'maximum_spend_exceeded', params: { amount: '10.00' } }, { maximum_amount: '10.00' }, [], undefined],
    [{ code: 'individual_use', params: { code: 'ten' } }, { individual_use: true }, [['other', other]], undefined],
    [{ code: 'individual_use_conflict', params: { code: 'solo' } }, {}, [['solo', solo]], undefined],
    [{ code: 'email_required' }, { email_restrictions: ['vip@example.com'] }, [], undefined],
    [{ code: 'email_not_allowed' }, { email_restrictions: ['vip@example.com'] }, [], 'buyer@example.com'],
    [{ code: 'not_applicable_to_cart' }, { product_ids: [999] }, [], undefined],
  ])('P2: check gives couponRefusal\'s English with code and params for %j', (rejection, extra, accepted, email) => {
    const codes = createDiscountCodes({ find: async () => null, productCategories: async () => new Map() });
    const refused = codes.check('ten', wooCoupon('ten', extra), sale(accepted, email));
    expect(refused).not.toBeNull();
    expect(typeof refused).toBe('object');
    const coded = refused as Exclude<typeof refused, string | null>;
    expect(coded.refusal).toBe(couponRefusal('ten', rejection));
    expect(coded.code).toBe(rejection.code);
    if (rejection.params?.amount !== undefined) expect(coded.params?.amount).toBe(rejection.params.amount);
    // individual_use names the coupon being applied; the conflict names the one already applied.
    if (rejection.code === 'individual_use') expect(coded.params?.code).toBe('ten');
    if (rejection.code === 'individual_use_conflict') expect(coded.params?.code).toBe('solo');
  });

  it("P2: the validator's own params.code wins over the input; without one, params.code is the input", () => {
    expect(couponRefusalDetailed('vip', { code: 'individual_use', params: { code: 'VIP' } })).toEqual(
      { refusal: couponRefusal('vip', { code: 'individual_use', params: { code: 'VIP' } }), code: 'individual_use', params: { code: 'VIP' } });
    expect(couponRefusalDetailed('ten', { code: 'expired' })).toEqual(
      { refusal: 'Coupon ten has expired', code: 'expired', params: { code: 'ten' } });
  });
});
