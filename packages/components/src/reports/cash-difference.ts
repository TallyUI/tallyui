/** A closure row's cash result in minor units, as WCPOS v2's `recordedMinor` summed as one row: the variance the store wrote; else 0 when no cash was expected; else counted (0 when uncounted) minus expected. */
export function cashDifference(figures: { expected: { cash?: number }; counted: { cash?: number }; variance: { cash?: number } }): number {
  return figures.variance.cash ?? (figures.expected.cash === undefined ? 0 : (figures.counted.cash ?? 0) - figures.expected.cash);
}
