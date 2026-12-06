import { expect, it } from 'vitest';
import { createOrderBuilder, type Order } from '../order';
import { goneLineWayOut } from './gone-line';

function order(marked: boolean[], reopened = true): Order {
  const currency = 'EUR';
  const builder = createOrderBuilder({ currency, taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  marked.forEach((_, index) => builder.addLine({ productId: `item-${index}`, name: `Item ${index}`, unitPrice: { amount: 10, currency } }));
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const snapshot = builder.getSnapshot();
  return { ...snapshot, ...(reopened ? { reopenedFor: 'unknown_variant' } : {}),
    lineItems: snapshot.lineItems.map((line, index) => marked[index] ? { ...line, unavailable: true } : line),
    payments: snapshot.payments.map((leg) => reopened ? { ...leg, reopened: true } : leg) };
}

it('W1: a marked line outside a reopened sale gives no hint', () => {
  expect(goneLineWayOut(order([false, true], false))).toBeNull();
});

it('W2: a reopened sale without a marked line gives no hint', () => {
  expect(goneLineWayOut(order([false, false]))).toBeNull();
});

it('W3: one gone line beside a sold line can be removed despite a reopened cash leg', () => {
  expect(goneLineWayOut(order([false, true]))).toBe('remove');
});

it('W4: a marked last line means discard', () => {
  expect(goneLineWayOut(order([true]))).toBe('discard');
});

it('W5: a carried coupon means discard', () => {
  expect(goneLineWayOut({ ...order([false, true]), coupons: [{ code: 'save', couponId: 'save', discountMinor: 1, discountTaxMinor: 0 }] })).toBe('discard');
});

it('W6: a coupon-coded discount without coupons means discard', () => {
  expect(goneLineWayOut({ ...order([false, true]), discounts: [{ id: 'discount', type: 'fixed', value: 1, amountMinor: 1, couponCode: 'save' }] })).toBe('discard');
});
