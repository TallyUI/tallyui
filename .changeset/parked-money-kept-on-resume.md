---
"@tallyui/pos": patch
---

A parked sale that holds a payment, or an amount entered but not completed, no longer loses its stored copy when `resume()` opens it while there is no register session. Before, the copy was removed and the next reload lost the sale with its payment. The copy now stays until the sale is finished, parked again or a session opens, and every change reaches it, also when its last payment is cancelled and another one is taken. `parkedOrderSummaries$`, `useParkedSales()` and `OrderManager` leave it out while a till holds the sale open, and it is back on the parked list after a reload. An app that reads the drafts collection with its own list must do the same: the `data` of such a draft has an `open` mark, which also stays after a reload, so leave the draft out only while the sale is open in a till.

When the stored copy of a finished sale cannot be removed (the device's storage refuses the write), the till now remembers that sale as finished until the page is reloaded (not when its last write fails after finishing):

- The till tries the removal again once the receipt is left, as long as the till screen stays open. A till screen closed from the receipt does not try again. If the leftover copy is the live draft of a register session, closing the till screen and opening it again in the same page, with a session and `orders`, removes it too. Before, the finished sale was put back in the cart. A card payment in progress that the leftover copy still names, because its cancelling was never saved, is then no longer shown.
- Without a session, and for a parked copy that was opened without one, the leftover copy then stays stored and is left out of the parked list in that page. After a reload the finished sale can be on the parked list again. `resume()` then finds the finished order when the app passes `orders`. Without `orders`, and for a store order opened in the till, the sale opens and could be paid again.
