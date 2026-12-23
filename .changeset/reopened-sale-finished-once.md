---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A refused sale that was reopened twice can no longer be finished twice. A till could hold two copies of one reopened sale, for example when its sale screen was hidden while the sale was reopened from another screen. Finishing both made two orders for one payment.

With `orders`, `useSale` now looks for an order that already finished the sale. `complete()` then makes no second order: it clears the copy and says "This sale was already finished as another order, which holds its payment. This copy was cleared." `resume` does the same for a parked copy. If a payment was also taken on the copy, `complete()` changes nothing and says to give that payment back first.

Pass `orders` to `useSale`: without it the check cannot run. The two messages are exported as `SALE_FINISHED_ELSEWHERE` and `SALE_FINISHED_ELSEWHERE_PAID`, with catalogue keys `pos_sale.finished_elsewhere` and `pos_sale.finished_elsewhere_paid`.
