---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A refused sale that is open in the cart can no longer be reopened a second time. Before, when an app did not tell `OrdersList` which sale was in the cart, or called `reopenRefusedOrder` itself, the till wrote a second copy of a sale that was still open. Both copies could be finished, which made two orders for one paid sale.

Now `reopenRefusedOrder` refuses a sale that a mounted `useSale` holds, with the new reason `open_in_cart`, and `OrdersList` says "This sale is already open in the cart. Finish it there." Nothing is written. Once the sale has left the cart, reopening works as before.

If your app has its own complete map over `ReopenRefusal`, add a text for `open_in_cart`.
