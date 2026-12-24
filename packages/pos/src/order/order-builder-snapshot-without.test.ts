import { expect, it, vi } from 'vitest';
import { couponPricingBasis, createOrderBuilder } from './order-builder';
import { restoreOrderDraft } from './order-drafts';

const options = { currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } };

function sale(amount = 1000, rate = 0) {
  const builder = createOrderBuilder({ ...options, taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => rate } });
  builder.addLine({ id: 'line', productId: 'p', name: 'Item', unitPrice: { amount, currency: 'EUR' } });
  return builder;
}

it.each([
  ['(A1) a full external payment holding a fee rate', 'paid'],
  ['(A6) a tax-exempt sale', 'exempt'],
  ['(A6) a coupon kept by the payment', 'coupon'],
])('%s matches removal on a second builder', (_name, scenario) => {
  const original = sale(1000, 200000);
  if (scenario === 'paid') original.addFee({ name: 'Fee', amountMinor: 100 });
  if (scenario === 'exempt') original.setTaxExempt(true);
  if (scenario === 'coupon') original.setCoupons(['save'], {
    kind: 'store-priced', basis: couponPricingBasis(original.getSnapshot()),
    priced: new Map([['save', { couponId: 'discount', lines: [{ lineId: 'line', amountMinor: 100 }] }]]),
  });
  const id = original.addPayment({ method: 'external', amountMinor: original.getSnapshot().totalMinor });
  const saved = original.getSnapshot();
  const restore = { ...options, keepTaxRates: true, keepCoupons: true };
  const builder = restoreOrderDraft(saved, restore);
  const second = restoreOrderDraft(saved, restore);
  if (scenario === 'coupon') expect(builder.getSnapshot().coupons?.[0].discountMinor).toBe(100);
  if (scenario === 'exempt') expect(builder.getSnapshot().exemptedFrom?.taxMinor).toBe(200);
  second.removePayment(id);
  const expected = second.getSnapshot();
  expect(builder.snapshotWithout([id]).order).toEqual({
    ...expected, updatedAt: expect.any(String),
    ...(expected.exemptedFrom ? { exemptedFrom: { ...expected.exemptedFrom, updatedAt: expect.any(String) } } : {}),
  });
});

it('(A2) keeps the taken cash and leaves the external amount due', () => {
  const builder = sale();
  const cash = { id: 'cash', method: 'cash', amountMinor: 400, sessionId: 'session' };
  builder.addPayment(cash);
  const id = builder.addPayment({ method: 'external', amountMinor: 600 });
  const { order } = builder.snapshotWithout([id]);
  expect(order.payments).toEqual([cash]);
  expect(order).toMatchObject({ paidMinor: 400, balanceDueMinor: 600 });
});

it('(A3) removes the cash rounding from the total and the saved parts', () => {
  const builder = sale(1002);
  const id = builder.addPayment({ method: 'cash', amountMinor: 1000 }, { minor: -2 });
  expect(builder.getSnapshot().totalMinor).toBe(1000);
  const { order, parts } = builder.snapshotWithout([id]);
  expect(order.totalMinor).toBe(1002);
  expect(order.cashRoundings).toBeUndefined();
  expect(parts).toEqual([]);
});

it('(A4) keeps only the other cash payment’s rounding part', () => {
  const builder = sale(1003);
  const first = builder.addPayment({ method: 'cash', amountMinor: 400 }, { minor: -1, kind: 'pick' });
  const second = builder.addPayment({ method: 'cash', amountMinor: 600 }, { minor: -2, kind: 'settle', dependsOn: [first] });
  const { order, parts } = builder.snapshotWithout([first]);
  expect(parts).toEqual([{ paymentId: second, minor: -2, kind: 'settle', dependsOn: [first] }]);
  expect(order.cashRoundings).toEqual([{ paymentId: second, minor: -2 }]);
});

it('(A5) clears change and restores the balance after excluding an overpayment', () => {
  const builder = sale(800);
  const id = builder.addPayment({ method: 'cash', amountMinor: 1000 });
  expect(builder.getSnapshot().changeDueMinor).toBe(200);
  expect(builder.snapshotWithout([id]).order).toMatchObject({ changeDueMinor: 0, balanceDueMinor: 800 });
});

it.each([false, true])('(A7) preserves live state and emits nothing even on error (build throws: %s)', throws => {
  const original = sale(1000);
  original.addFee({ name: 'Fee', amountMinor: 2 });
  const id = original.addPayment({ method: 'cash', amountMinor: 1000 }, { minor: -2 });
  const builder = restoreOrderDraft(original.getSnapshot(), {
    ...options, keepTaxRates: true,
    taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => {
      if (throws) throw new Error('rate unavailable');
      return 200000;
    } },
  });
  const before = builder.getSnapshot(), parts = builder.getCashRoundingParts();
  const observer = vi.fn();
  const subscription = builder.order$.subscribe(observer);
  observer.mockClear();
  if (throws) expect(() => builder.snapshotWithout([id])).toThrow('rate unavailable');
  else expect(builder.snapshotWithout([id]).order.payments).toEqual([]);
  expect(observer).not.toHaveBeenCalled();
  subscription.unsubscribe();
  expect(builder.getSnapshot()).toBe(before);
  expect(builder.getCashRoundingParts()).toEqual(parts);
  builder.setNote('next build');
  expect(builder.getSnapshot().payments).toEqual(before.payments);
  expect(builder.getSnapshot().cashRoundings).toEqual(before.cashRoundings);
});

it.each([['empty', []], ['unknown', ['missing']]] as const)('(A8) keeps the order and parts for %s ids', (_case, ids) => {
  const builder = sale(1002);
  builder.addPayment({ method: 'cash', amountMinor: 1000 }, { minor: -2 });
  expect(builder.snapshotWithout(ids)).toEqual({
    order: { ...builder.getSnapshot(), updatedAt: expect.any(String) }, parts: builder.getCashRoundingParts(),
  });
});

it('(A9) excludes a locked payment from the copy', () => {
  const builder = sale();
  const id = builder.addPayment({ method: 'external', amountMinor: 1000, locked: true });
  expect(builder.snapshotWithout([id]).order.payments).toEqual([]);
  expect(builder.getSnapshot().payments[0].locked).toBe(true);
});
