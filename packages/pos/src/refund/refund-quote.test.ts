import { describe, expect, it } from 'vitest';
import { refundSelectionKey, type RefundSelection } from './refund-quote';

const a = { orderLineId: 'a', quantity: 1, restock: true };
const b = { orderLineId: 'b', quantity: 2, restock: false };
const base: Omit<RefundSelection, 'selectionKey'> = {
  lines: [a, b], shippingMinor: 0, adjustmentMinor: 0, cashRoundingMinor: 0, destination: 'cash',
};

describe('refundSelectionKey', () => {
  it('gives the same key for the same lines in any order', () => {
    const reversed = { ...base, lines: [b, a] };
    expect(refundSelectionKey(base)).toBe(refundSelectionKey(reversed));
    expect(base.lines).toStrictEqual([a, b]);
    expect(reversed.lines).toStrictEqual([b, a]);
  });

  it.each([
    { lines: [{ ...a, quantity: 2 }, b] },
    { lines: [{ ...a, restock: false }, b] },
    { shippingMinor: 250 },
    { adjustmentMinor: -100 },
    { cashRoundingMinor: 2 },
    { destination: 'original_method' as const },
  ])('changes the key when any field changes: %j', (change) => {
    expect(refundSelectionKey({ ...base, ...change })).not.toBe(refundSelectionKey(base));
  });

  it('gives a different key for an empty selection than for one line', () => {
    expect(refundSelectionKey({ ...base, lines: [] })).not.toBe(refundSelectionKey({ ...base, lines: [a] }));
  });
});
