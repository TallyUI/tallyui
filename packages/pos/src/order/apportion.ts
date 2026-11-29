/**
 * Splits `totalMinor` (a safe integer >= 0) over `weights` by largest remainders (docs/contract/order-create-v9.md):
 * take each share's floor of totalMinor × w / Σw, then give the leftover units, one each, to the largest fractional parts.
 * Ties go to the lower index. A negative weight counts as 0. When every weight is 0 and totalMinor is not,
 * the whole total goes to `fallbackIndex`. Exact BigInt arithmetic throughout.
 */
export function apportionLargestRemainders(weights: readonly bigint[], totalMinor: number, fallbackIndex: number): number[] {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new RangeError('Total must be a safe integer >= 0');
  if (totalMinor === 0) return weights.map(() => 0);
  const positive = weights.map((weight) => weight < 0n ? 0n : weight);
  const sum = positive.reduce((total, weight) => total + weight, 0n);
  if (sum === 0n) {
    if (!Number.isInteger(fallbackIndex) || fallbackIndex < 0 || fallbackIndex >= weights.length)
      throw new RangeError('Fallback index is out of range');
    return weights.map((_, index) => index === fallbackIndex ? totalMinor : 0);
  }
  const total = BigInt(totalMinor);
  const shares = positive.map((weight) => total * weight / sum);
  const remainders = positive.map((weight) => total * weight % sum);
  let leftover = total - shares.reduce((amount, share) => amount + share, 0n);
  const ranked = remainders.map((_, index) => index)
    .sort((a, b) => remainders[a] === remainders[b] ? a - b : remainders[a] > remainders[b] ? -1 : 1);
  for (const index of ranked) {
    if (leftover === 0n) break;
    shares[index] += 1n;
    leftover -= 1n;
  }
  return shares.map(Number);
}

/**
 * Splits `totalMinor` (a safe integer >= 0) over `weights` by Sainte-Laguë (highest averages, divisors 1, 3, 5, …):
 * each unit in turn goes to the weight with the greatest w / (2s + 1), s being its units so far, compared exactly by
 * BigInt cross-multiplication; ties go to the lower index. A negative weight counts as 0 and a 0 weight takes nothing.
 * House-monotone: a larger total never gives a weight less, so the difference between two totals is never negative
 * (ADR-097). Whole weights with totalMinor = Σw each take themselves. When every weight is 0 and totalMinor is not,
 * the whole total goes to `fallbackIndex`. Runs one step per unit of totalMinor.
 */
export function apportionSainteLague(weights: readonly bigint[], totalMinor: number, fallbackIndex: number): number[] {
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0 || !weights.some(weight => weight > 0n)) return apportionLargestRemainders(weights, totalMinor, fallbackIndex);
  const divisors = weights.map(() => 1n);
  for (let unit = 0; unit < totalMinor; unit++) {
    const winner = weights.reduce((best, weight, index) => weight * divisors[best] > weights[best] * divisors[index] ? index : best, 0);
    divisors[winner] += 2n;
  }
  return divisors.map(divisor => Number((divisor - 1n) / 2n));
}
