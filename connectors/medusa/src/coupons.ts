import { minorUnitDigits, type StoreOrder } from '@tallyui/core';
import { medusaDecimal } from './money';

type Ratio = { n: bigint; d: bigint };
const zero: Ratio = { n: 0n, d: 1n };
function ratio(n: bigint, d: bigint): Ratio {
  let divisor = n;
  let remainder = d;
  while (remainder !== 0n) [divisor, remainder] = [remainder, divisor % remainder];
  if ((divisor < 0n) !== (d < 0n)) divisor = -divisor;
  return { n: n / divisor, d: d / divisor };
}
const add = (left: Ratio, right: Ratio) => ratio(left.n * right.d + right.n * left.d, left.d * right.d);
const subtract = (left: Ratio, right: Ratio) => add(left, { n: -right.n, d: right.d });
const times = (left: Ratio, right: Ratio) => ratio(left.n * right.n, left.d * right.d);
const divide = (left: Ratio, right: Ratio) => ratio(left.n * right.d, left.d * right.n);
function amount(value: unknown): Ratio {
  const { digits, scale } = medusaDecimal(value);
  return ratio(digits, 10n ** BigInt(scale));
}

function roundedTotal(values: Ratio[], unit: bigint): bigint {
  const { n, d } = values.reduce(add, zero);
  return (n * unit + (n < 0n ? -(d / 2n) : d / 2n)) / d;
}

function allocate(values: Ratio[], unit: bigint, target: bigint): bigint[] {
  const scaled = values.map(({ n, d }) => ratio(n * unit, d));
  const floors = scaled.map(({ n, d }) => n / d - (n % d < 0n ? 1n : 0n));
  let remaining = target - floors.reduce((sum, floor) => sum + floor, 0n);
  const ranked = scaled.map(({ n, d }, index) => ({ index, n: n - floors[index]! * d, d }));
  ranked.sort((left, right) => {
    const difference = left.n * right.d - right.n * left.d;
    return difference > 0n ? -1 : difference < 0n ? 1 : 0;
  });
  for (const { index } of ranked) {
    if (remaining === 0n) break;
    floors[index] = floors[index]! + 1n;
    remaining -= 1n;
  }
  return floors;
}

/** Medusa's tax-inclusive adjustments carry gross amounts; other adjustments carry net amounts.
 * Net and tax are each allocated by largest remainder to the order's own rounded figures, so neither is negative.
 * Gross per code is net + tax. */
export function medusaCoupons(owners: readonly Record<string, unknown>[], currency: string): StoreOrder['coupons'] {
  const buckets = new Map<string, { gross: Ratio; tax: Ratio }>();
  const uncoded = { gross: zero, tax: zero };
  for (const { adjustments, discount_total, discount_tax_total } of owners) {
    if (!Array.isArray(adjustments) || !adjustments.length || !adjustments.every((row): row is Record<string, unknown> =>
      row !== null && typeof row === 'object' && !Array.isArray(row))) continue;
    const gross = amount(discount_total);
    const tax = amount(discount_tax_total);
    const net = subtract(gross, tax);
    const weighted = adjustments.map((adjustment) => {
      const value = amount(adjustment.amount);
      const weight = adjustment.is_tax_inclusive === true || net.n === 0n ? value : times(value, divide(gross, net));
      return { code: adjustment.code, weight };
    });
    const sum = weighted.reduce((sum, { weight }) => add(sum, weight), zero);
    if (sum.n === 0n) continue;
    for (const { code, weight } of weighted) {
      let bucket = uncoded;
      if (typeof code === 'string' && code.length > 0) {
        bucket = buckets.get(code) ?? { gross: zero, tax: zero };
        buckets.set(code, bucket);
      }
      const share = divide(weight, sum);
      bucket.gross = add(bucket.gross, times(gross, share));
      bucket.tax = add(bucket.tax, times(tax, share));
    }
  }
  if (!buckets.size) return [];
  const ordered = [...buckets.values(), uncoded];
  const unit = 10n ** BigInt(minorUnitDigits(currency));
  const netValues = ordered.map((bucket) => subtract(bucket.gross, bucket.tax));
  const grossTarget = roundedTotal(ordered.map((bucket) => bucket.gross), unit);
  const netTarget = roundedTotal(netValues, unit);
  const taxTarget = grossTarget - netTarget;
  const net = allocate(netValues, unit, netTarget);
  const tax = allocate(ordered.map((bucket) => bucket.tax), unit, taxTarget);
  return [...buckets.keys()].map((code, index) => ({
    code, discountMinor: Number(net[index]!), discountTaxMinor: Number(tax[index]!),
  }));
}
