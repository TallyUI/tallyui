import { expect, it, vi } from 'vitest';
import { createOrderBuilder, type Order } from '../order';
import { goneClearHeld, goneLineWayOut, goneMarksToClear } from './gone-line';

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

it('GL1: only marked catalogue lines on an unknown_variant sale are checked and only sold lines clear', () => {
  const sale = order([true, true, true, false]);
  const [simple, variant, custom, unmarked] = sale.lineItems;
  const lines = [simple, { ...variant, variantId: 'v1' }, { ...custom, custom: true as const }, unmarked];
  const lookup = vi.fn((_productId: string, variantId?: string) => variantId === 'v1');
  expect(goneMarksToClear({ ...sale, reopenedFor: undefined, lineItems: lines }, lookup)).toEqual([]);
  expect(lookup).not.toHaveBeenCalled();
  expect(goneMarksToClear({ ...sale, lineItems: lines }, lookup)).toEqual([simple.id]);
  expect(lookup.mock.calls).toEqual([[simple.productId, undefined], [variant.productId, 'v1']]);
});

it.each([
  { from: 'discard', to: 'remove', marked: [true, true], clear: [1], held: true },
  { from: 'discard', to: null, marked: [true, true], clear: [0, 1], held: false },
  { from: 'discard', to: null, marked: [true, true], clear: [0, 1], rounded: true, held: true },
  { from: 'discard', to: 'discard', marked: [true, true], clear: [1], coupon: true, held: false },
  { from: 'remove', to: 'remove', marked: [true, true, false], clear: [1], held: false },
  { from: 'remove', to: null, marked: [true, false], clear: [0], rounded: true, held: true },
  { from: 'remove', to: null, marked: [true, false], clear: [0], held: false },
])('GL2: $from to $to, held=$held', ({ marked, clear, rounded, coupon, held }) => {
  const sale = order(marked);
  if (rounded) sale.cashRoundings = [{ paymentId: sale.payments[0].id, minor: 1 }];
  if (coupon) sale.coupons = [{ code: 'save', couponId: 'save', discountMinor: 1, discountTaxMinor: 0 }];
  const ids = clear.map((index) => sale.lineItems[index].id);
  expect(goneClearHeld(sale, ids, false)).toBe(held);
  if (rounded) expect(goneClearHeld(sale, ids, true)).toBe(false);
});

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

const newLeg = { id: 'new', method: 'external', amountMinor: 1, status: 'captured' } as const;

it('W7: cancel a new captured payment before removing a gone line', () => {
  const sale = order([false, true]);
  expect(goneLineWayOut({ ...sale, payments: [...sale.payments, newLeg] })).toBe('cancel_payment');
});

it('W8: a gone last line still means discard with a new payment', () => {
  const sale = order([true]);
  expect(goneLineWayOut({ ...sale, payments: [...sale.payments, newLeg] })).toBe('discard');
});

it('W9: a voided new payment does not prevent removal', () => {
  const sale = order([false, true]);
  expect(goneLineWayOut({ ...sale, payments: [...sale.payments, { ...newLeg, status: 'voided' }] })).toBe('remove');
});
