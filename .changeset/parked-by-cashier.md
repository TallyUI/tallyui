---
'@tallyui/pos': minor
---

Each sale `useSale` parks now records the cashier who parked it. The parked draft's saved order JSON gains a `parkedBy` key, set to the hook's `cashierRef`; the drafts schema is unchanged. `ParkedOrderSummary` and `OpenSale` gain an optional `parkedBy`. `writeOrderDraft` takes a new optional fourth argument, `{ parkedBy }`. Two new functions use the stamp for a hand-over between cashiers:
- `parkedFor(parked, cashierRef)` returns the sales that cashier parked, plus every sale parked without a stamp. This covers sales parked before this release, so none is hidden.
- `openCartCounts(parked)` returns each cashier's count, for `CashierSheet`'s `openCarts`.

Register figures still count every parked sale.
