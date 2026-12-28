import { describe, expect, it } from 'vitest';
import { addQuantities, formatQuantity, isValidQuantity, isWireQuantity, lineGrossMinor, QUANTITY_PLACES, quantityUnits } from './quantity';

describe('formatQuantity', () => {
  it.each([
    ['Q1', 2, '2'], ['Q2', 2.5, '2.5'], ['Q3', 0.333333, '0.333333'], ['Q4', 0.1 + 0.2, '0.3'], ['Q5', 0.000001, '0.000001'], ['Q6', 0, '0'],
  ])('%s: %s reads as %s', (_, quantity, text) => {
    expect(formatQuantity(quantity)).toBe(text);
  });
  it('Q7: 1234.5 takes the separator and no grouping', () => {
    expect(formatQuantity(1234.5, ',')).toBe('1234,5');
  });
});

describe('isWireQuantity', () => {
  it.each([1, 0.000001, 1.5, 8589934591.5])('accepts %s', quantity => {
    expect(isWireQuantity(quantity)).toBe(true);
  });
  it.each([0, -1, -0.5, 1e-7, 1e-13, 0.1 + 0.2, 5000000000.0000105, 2 ** 33 + 0.5, NaN, Infinity])('refuses %s', quantity => {
    expect(isWireQuantity(quantity)).toBe(false);
  });
});

describe('isValidQuantity', () => {
  it('refuses a quantity that rounds to zero units, including in gross and addition', () => {
    expect(isValidQuantity(1e-13, true)).toBe(false);
    expect(isValidQuantity(4e-13, true)).toBe(false);
    expect(() => lineGrossMinor(100, 1e-13)).toThrow(RangeError);
    expect(() => addQuantities(1e-13, 1)).toThrow(RangeError);
  });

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

  it('(q7) refuses a decimal quantity from 2^33 up; whole quantities are unchanged', () => {
    const ambiguousQuantity = Number('8589935548.664006');
    expect(isValidQuantity(8589934592.5, true)).toBe(false);
    expect(isValidQuantity(ambiguousQuantity, true)).toBe(false);
    expect(isValidQuantity(8589934591.999999, true)).toBe(true);
    expect(isValidQuantity(8589934592, true)).toBe(true);
    expect(isValidQuantity(8589934592)).toBe(true);
    expect(lineGrossMinor(1000000, 8589934591.999999)).toBe(8589934591999999);
    expect(lineGrossMinor(1, 8589934592)).toBe(8589934592);
    expect(() => lineGrossMinor(1000000, ambiguousQuantity)).toThrow(RangeError);
    expect(() => addQuantities(8589934592.5, 1)).toThrow(RangeError);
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

  it('(QG6) exact micro-units at 2^31 and 2^32', () => {
    const failures: string[] = [];
    for (const k of [31, 32]) {
      const whole = 2 ** k;
      for (let i = 0; i < 500; i++) {
        const frac = 1 + i * 1999;
        const quantity = Number(`${whole}.${String(frac).padStart(6, '0')}`);
        const units = BigInt(whole) * 1000000n + BigInt(frac);
        if (lineGrossMinor(1000000, quantity) !== Number(units)) failures.push(`lineGrossMinor: ${quantity}`);
        if (addQuantities(quantity, 0.000001) !== Number(`${whole}.${String(frac + 1).padStart(6, '0')}`)) failures.push(`addQuantities: ${quantity}`);
      }
    }
    expect(failures).toEqual([]);
    expect(lineGrossMinor(1000000, 4294967296.0002)).toBe(4294967296000200);
  });

  it('(QG7) refuses a negative decimal quantity before it reaches the micro-units; negative whole quantities keep the integer path', () => {
    for (const quantity of [-0.5, -1.5, -0.000001]) expect(() => lineGrossMinor(100, quantity)).toThrow(RangeError);
    for (const [a, b] of [[1.5, -1], [-0.5, 1], [-1.5, -0.5], [2.5, -0.5]]) expect(() => addQuantities(a, b)).toThrow(RangeError);
    expect(lineGrossMinor(100, -2)).toBe(-200);
    expect(addQuantities(3, -1)).toBe(2);
  });
});

describe('quantityUnits', () => {
  it('(U1) turns 0 into 0 units', () => {
    expect(quantityUnits(0)).toBe(0n);
  });
  it('(U2) turns a whole quantity into a million units each', () => {
    expect([1, 3, 8].map(quantityUnits)).toEqual([1000000n, 3000000n, 8000000n]);
  });
  it('(U3) is exact at 2^33', () => {
    expect(quantityUnits(2 ** 33)).toBe(8589934592000000n);
  });
  it('(U4) is exact at the largest safe integer', () => {
    expect(quantityUnits(Number.MAX_SAFE_INTEGER)).toBe(9007199254740991000000n);
  });
  it('(U5) keeps the units of decimal quantities', () => {
    expect([0.5, 2.5, 0.000001].map(quantityUnits)).toEqual([500000n, 2500000n, 1n]);
  });
});
