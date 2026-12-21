---
"@tallyui/pos": minor
"@tallyui/components": minor
---

A register can be closed when a sale paid on the store's order-pay page cannot be added to the session that listed it at opening, and the Z says what is missing (WOO-ORDER-PAY).

- After five failed tries, `RegisterPageSaleNotBookedError` carries `sales` and its message names each sale's amount and store order. `closeSession` then takes `leaveOut`, the sales and amounts the cashier saw, and closes without them. It refuses if they are not exactly the ones still held. With `varianceThreshold` set, `approvedBy` is required for this step whatever the count. Within the threshold the store's `approval` is not asked for, so a till that has lost the store can still close. `closureVariance` takes the same `leaveOut`.
- `RegisterCount` names the sale and its amount, and offers "Close without this sale" behind a second confirm. It asks `approve` for every such close, with `leaveOut` in its input: pass it on to `closureVariance`. The confirm needs a `PortalHost` in the tree.
- The closure keeps each such sale in `breakdowns.held_out_sales`, with who confirmed and when. `closureFigures` returns `heldOutSales`. `ClosureSheet`, also in a blind count, and the closure document say that the sale was held out and why. The sale stays held, and the next opening lists it. Expected cash does not include it.
- A sale listed at opening that is not in the session's sales at the close, for example because the store cancelled it, leaves its cash and order ids in `breakdowns.held_cash_not_in_sales`. `closureFigures` returns `heldCashNotInSales`, and `ClosureSheet` and the closure document show "Held at opening, not in these sales". Expected cash and the variance are unchanged.
- The closure document's variance note is now filled: the cashier's count note, and a sentence for each sale held out. A template that prints that note will show it.
- The 30 second booking retry stops once no listed sale is waiting.
