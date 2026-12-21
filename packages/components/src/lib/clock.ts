/** A monotonic millisecond clock: a wall-clock change cannot stretch or shorten a timed window. Its own module so tests can move it. */
export function monotonicNow(): number {
  return performance.now();
}
