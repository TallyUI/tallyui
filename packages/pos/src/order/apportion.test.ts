import { describe, expect, it } from 'vitest';
import { apportionLargestRemainders, apportionSainteLague } from './apportion';

describe('apportionLargestRemainders', () => {
  it('splits exact proportions', () => {
    expect(apportionLargestRemainders([1n, 3n], 8, 0)).toEqual([2, 6]);
  });

  it('gives the leftover to the largest fraction', () => {
    expect(apportionLargestRemainders([1n, 1n, 2n], 5, 0)).toEqual([1, 1, 3]);
  });

  it('breaks ties by the lower index', () => {
    expect(apportionLargestRemainders([1n, 1n, 1n], 2, 0)).toEqual([1, 1, 0]);
  });

  it('counts a negative weight as zero', () => {
    expect(apportionLargestRemainders([-5n, 2n], 4, 0)).toEqual([0, 4]);
  });

  it('gives an all-zero split to the fallback', () => {
    expect(apportionLargestRemainders([0n, 0n, 0n], 7, 1)).toEqual([0, 7, 0]);
  });

  it('returns zeros for a zero total even with weights', () => {
    expect(apportionLargestRemainders([3n, 4n], 0, 0)).toEqual([0, 0]);
  });

  it('keeps big weights exact', () => {
    const total = 9_007_199_254_740_991;
    const shares = apportionLargestRemainders([10n ** 18n, 10n ** 18n + 1n], total, 0);
    expect(shares[0] + shares[1]).toBe(total);
    expect(shares[1]).toBe(shares[0] + 1);
  });

  it('rejects a negative total', () => {
    expect(() => apportionLargestRemainders([1n], -1, 0)).toThrow(RangeError);
  });

  it('rejects a fractional total', () => {
    expect(() => apportionLargestRemainders([1n], 1.5, 0)).toThrow(RangeError);
  });

  it('rejects an unsafe total', () => {
    expect(() => apportionLargestRemainders([1n], 2 ** 53, 0)).toThrow(RangeError);
  });

  it('rejects an out-of-range fallback when needed', () => {
    expect(() => apportionLargestRemainders([0n], 1, 1)).toThrow(RangeError);
  });

  it('returns an empty split for an empty input and zero total', () => {
    expect(apportionLargestRemainders([], 0, -1)).toEqual([]);
  });
});

describe('apportionSainteLague', () => {
  // Reference only: the original unit-step loop.
  function unitStep(weights: readonly bigint[], totalMinor: number): number[] {
    const divisors = weights.map(() => 1n);
    for (let unit = 0; unit < totalMinor; unit++) {
      const winner = weights.reduce((best, weight, index) => weight * divisors[best] > weights[best] * divisors[index] ? index : best, 0);
      divisors[winner] += 2n;
    }
    return divisors.map(divisor => Number((divisor - 1n) / 2n));
  }

  it('AS1 equals the unit-step reference over random weights and totals', () => {
    let seed = 1525;
    const randomBelow = (limit: number) => {
      let value = seed = (seed + 0x6d2b79f5) | 0;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return Math.floor(((value ^ (value >>> 14)) >>> 0) / 2 ** 32 * limit);
    };
    for (let caseIndex = 0; caseIndex < 1000; caseIndex++) {
      const weights = Array.from({ length: 1 + randomBelow(6) }, () => {
        const category = randomBelow(100);
        if (category < 15) return 0n;
        if (category < 22) return -BigInt(1 + randomBelow(50));
        if (category < 70) return BigInt(1 + randomBelow(20));
        return BigInt(1 + randomBelow(1_000_000_000_000));
      });
      if (!weights.some(weight => weight > 0n)) continue;
      const totalMinor = 1 + randomBelow(3000);
      const result = apportionSainteLague(weights, totalMinor, 0);
      expect(result).toStrictEqual(unitStep(weights, totalMinor));
      expect(result.reduce((sum, share) => sum + share, 0)).toBe(totalMinor);
    }
  });

  it('AS2 splits 10^9 over 3 rows in under 50 ms', () => {
    const start = performance.now();
    const equal = apportionSainteLague([1n, 1n, 1n], 1_000_000_000, 0);
    const uneven = apportionSainteLague([5000000n, 3n, 7n], 1_000_000_000, 0);
    const elapsed = performance.now() - start;
    expect(equal).toStrictEqual([333333334, 333333333, 333333333]);
    expect(uneven).toStrictEqual([999998000, 600, 1400]);
    expect(elapsed).toBeLessThan(50);
  });
});
