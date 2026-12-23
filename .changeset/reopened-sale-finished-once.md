---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A refused sale that was reopened twice can no longer be finished twice. A till could hold two copies of one reopened sale, for example when its sale screen was hidden while the sale was reopened from another screen. Finishing both made two orders for one payment.

With `orders`, `useSale` now looks for an order that already finished the sale. `complete()` then makes no second order: it clears the copy and says "This sale was already finished as another order, which holds its payment. This copy was cleared." `resume` does the same for a parked copy. If a payment was also taken on the copy, `complete()` changes nothing and says to give that payment back first; `resume` opens the sale and says the same. When the till cannot give it back, as with a payment the card reader already took, it says to park the sale and ask a manager.

A payment taken on such a copy is no longer lost. After a restart, the till keeps a copy whose payment the finished order does not hold, and the register's expected amounts and the Z count that payment. Before, the copy was removed and its payment was in no figure. A payment pre-filled with `setTender` has no time until its order is made: it does not keep a copy after a restart, and no figure counts it.

`cancelReopenedHold` and `releaseReopenedHold` also look for that order first. If there is one, nothing is sent to the card reader.

Pass `orders` to `useSale`: without it the check cannot run. The messages are exported as `SALE_FINISHED_ELSEWHERE`, `SALE_FINISHED_ELSEWHERE_PAID` and `SALE_FINISHED_ELSEWHERE_READER`, with catalogue keys `pos_sale.finished_elsewhere`, `pos_sale.finished_elsewhere_paid` and `pos_sale.finished_elsewhere_reader`.
