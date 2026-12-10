import type { ParkedOrderSummary } from './order-drafts';

/** T10: the parked sales a cashier sees: those they parked, plus every unstamped draft (parked before T10, by OrderManager, or a reopened order). */
export function parkedFor<T extends Pick<ParkedOrderSummary, 'parkedBy'>>(parked: readonly T[], cashierRef: string): T[] {
  return parked.filter((draft) => !draft.parkedBy || draft.parkedBy === cashierRef);
}

/** T10: stamped parked sales per cashier, for CashierSheet's `openCarts` on the "Hand the till to" rows; unstamped drafts are counted for no one. */
export function openCartCounts(parked: readonly Pick<ParkedOrderSummary, 'parkedBy'>[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { parkedBy } of parked) if (parkedBy) counts.set(parkedBy, (counts.get(parkedBy) ?? 0) + 1);
  return counts;
}
