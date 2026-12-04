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

  it('(q4) accepts every six-place quantity from 2^14 to 2^32', () => {
    const failures: number[] = [];
    for (let k = 14; k <= 32; k++) {
      for (let i = 0; i < 500; i++) {
        const quantity = Number(`${2 ** k}.${String(1 + i * 1999).padStart(6, '0')}`);
        if (!isValidQuantity(quantity, true)) failures.push(quantity);
      }
    }
    expect(failures).toEqual([]);
    expect(isValidQuantity(16384.000015, true)).toBe(true);
  });

  it('(q5) still accepts a float sum near the grid', () => {
    for (const quantity of [0.1 + 0.2, 0.7 + 0.1, 1.1 + 2.2]) expect(isValidQuantity(quantity, true)).toBe(true);
  });

  it('(q6) refuses off-grid quantities, large and tiny', () => {
    for (const quantity of [16384.0000155, 1048576.0000005, 1e-7]) expect(isValidQuantity(quantity, true)).toBe(false);
    expect(isValidQuantity(16384.000015)).toBe(false);
  });
});
