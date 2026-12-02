import { describe, expect, it } from 'vitest';
import { isValidQuantity, QUANTITY_PLACES } from './quantity';

describe('isValidQuantity', () => {
  it('(q1) accepts only positive whole numbers by default', () => {
    for (const quantity of [1, 2, 1e6]) expect(isValidQuantity(quantity)).toBe(true);
    for (const quantity of [1.5, 0, -1, NaN, Infinity, '2' as unknown as number]) expect(isValidQuantity(quantity)).toBe(false);
  });

  it('(q2) accepts positive decimal quantities on the six-place grid', () => {
    for (const quantity of [1.5, 0.125, 0.000001, 2]) expect(isValidQuantity(quantity, true)).toBe(true);
    for (const quantity of [1.0000001, 0, -0.5, NaN, Infinity, 1e10]) expect(isValidQuantity(quantity, true)).toBe(false);
  });

  it('(q3) uses six quantity places', () => {
    expect(QUANTITY_PLACES).toBe(6);
  });
});
