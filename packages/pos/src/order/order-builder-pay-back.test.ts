import { expect, it } from 'vitest';
import { createOrderBuilder } from './order-builder';

const options = { currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 200000 } };
const line = (productId: string, amount: number) => ({ productId, name: productId, unitPrice: { amount, currency: 'EUR' } });

it('uses the post-line-discount base, before tax, fees and order discounts', () => {
  const builder = createOrderBuilder(options);
  const kept = builder.addLine(line('kept', 62)), removed = builder.addLine(line('gone', 51));
  builder.applyLineDiscount(kept, { type: 'fixed', value: 11 });
  builder.addFee({ name: 'Fee', amountMinor: 5 });
  expect(builder.orderDiscountBase()).toBe(102);
  builder.applyOrderDiscount({ type: 'fixed', value: 15, basisMinor: builder.orderDiscountBase() });
  builder.applyOrderDiscount({ type: 'fixed', value: 10 });
  expect(builder.orderDiscountBase()).toBe(102);
  expect(builder.getSnapshot().discounts.map((discount) => discount.amountMinor)).toEqual([15, 10]);
  builder.removeItem(removed);
  expect(builder.orderDiscountBase()).toBe(51);
  expect(builder.getSnapshot().discounts.map((discount) => discount.amountMinor)).toEqual([8, 10]);
  builder.addLine(line('larger', 100));
  expect(builder.getSnapshot().discounts[0].amountMinor).toBe(15);
});

it('replaces all rounding parts without carrying their old rules or zero entries', () => {
  const builder = createOrderBuilder({ ...options, reopenedFor: 'unknown_variant' });
  const first = builder.addPayment({ method: 'cash', amountMinor: 30 }, { kind: 'settle', minor: 2, rule: { incrementMinor: 5, mode: 'nearest' } });
  const last = builder.addPayment({ method: 'cash', amountMinor: 20 });
  builder.setCashRoundings([{ paymentId: first, minor: 0 }, { paymentId: last, minor: -1 }]);
  expect(builder.getSnapshot().cashRoundings).toEqual([{ paymentId: last, minor: -1 }]);
  expect(builder.getCashRoundingParts()).toEqual([{ paymentId: last, minor: -1, kind: 'unknown', dependsOn: [] }]);
  builder.setCashRoundings([]);
  expect(builder.getSnapshot().cashRoundings).toBeUndefined();
  expect(builder.getCashRoundingParts()).toEqual([]);
  expect(builder.getSnapshot().reopenedFor).toBe('unknown_variant');
  builder.clear();
  expect(builder.getSnapshot()).not.toHaveProperty('reopenedFor');
});
