import { describe, expect, it } from 'vitest';
import { addQuantities, isValidQuantity, lineGrossMinor, QUANTITY_PLACES } from './quantity';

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

describe('lineGrossMinor and addQuantities', () => {
  it('QG1 rounds a fractional line gross to whole minor units', () => {
    expect(lineGrossMinor(333, 1.5)).toBe(500);
    expect(lineGrossMinor(1000, 0.125)).toBe(125);
  });

  it('QG2 keeps whole quantities, including those too large to scale', () => {
    expect(lineGrossMinor(333, 3)).toBe(999);
    expect(lineGrossMinor(1, 1e10)).toBe(1e10);
  });

  it('QG3 (DQ8) rounds exact halves away from zero for sales and returns', () => {
    expect(lineGrossMinor(100, 1.005)).toBe(101);
    expect(lineGrossMinor(-100, 1.005)).toBe(-101);
  });

  it('QG4 adds exact grid quantities and large whole quantities', () => {
    expect(addQuantities(0.1, 0.2)).toBe(0.3);
    expect(addQuantities(1e10, 1)).toBe(1e10 + 1);
  });

  it('QG5 refuses off-grid quantities, fractional prices and unsafe gross', () => {
    expect(() => lineGrossMinor(100, 1.0000001)).toThrow(RangeError);
    expect(() => lineGrossMinor(100.5, 1)).toThrow(RangeError);
    expect(() => lineGrossMinor(Number.MAX_SAFE_INTEGER, 2)).toThrow(RangeError);
    expect(() => addQuantities(1.0000001, 1)).toThrow(RangeError);
    expect(() => addQuantities(1, 1.0000001)).toThrow(RangeError);
  });
});
