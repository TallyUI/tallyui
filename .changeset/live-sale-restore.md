---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A sale that holds a payment survives a till restart (#1357, U3 b). While the live sale holds a payment leg and a session is in force, `useSale` keeps it in `drafts` as a live draft under its own id. A live draft is never listed as parked. Parking the sale turns it into an ordinary parked draft. Once the sale completes, its stored order counts in the draft's place, and starting the next sale removes the draft. The `autosave: false` option turns this off. A failed write never stops the sale; it logs a `sale-autosave-failed` fact.

When `useSale` starts with `drafts`, `orders` and an open session:
- A live draft whose order is already stored is deleted.
- The newest live draft from the same session and register, holding only till legs, is resumed into an empty cart. `sale.restored` is then set until `dismissRestored()` is called or the sale changes.
- Any other live draft becomes an ordinary parked sale marked `unfinished`. This covers a draft from an earlier session, from another register, or holding a card terminal leg; restoring a terminal leg waits for the server re-read.

Each outcome logs a `sale-restored` fact.

`registerView()` gives no `saleId` on the receipt. `ParkedOrderSummary` gains `unfinished?: { sessionId, at }`.

`Cart` shows a "Sale brought back" notice with Dismiss while `sale.restored` is set. `ParkedSales` labels a row that carries `unfinished`.
