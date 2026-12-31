---
"@tallyui/pos": patch
---

A parked sale that holds a payment, or an amount entered but not completed, no longer loses its stored copy when `resume()` opens it while there is no register session. Before, the copy was removed and the next reload lost the sale with its payment. The copy now stays until the sale is finished, parked again or a session opens, and every change reaches it, also when its last payment is cancelled and another one is taken. `parkedOrderSummaries$`, `useParkedSales()` and `OrderManager` leave it out while a till holds the sale open, and it is back on the parked list after a reload. An app that reads the drafts collection with its own list must do the same: the `data` of such a draft has an `open` mark, which also stays after a reload, so leave the draft out only while the sale is open in a till.

A finished sale whose stored copy could not be written or removed is no longer put back in the cart when the till screen closes and opens again in the same page: the leftover copy is removed. After a page reload it comes back as before.
