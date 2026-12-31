---
"@tallyui/pos": patch
---

The stored copy of a finished sale no longer comes back on the parked list for good after a restart, when the app passes `orders` with `drafts`. A till that starts now looks for parked copies that were open in a till when the app stopped, and removes those whose sale a stored order has finished. It does this with and without a register session, and not with `autosave: false`. A copy that holds a payment the finished order does not hold stays, and so does the record of a discard a manager approved.

- `resume()` now also looks for the finished order of a reopened store order whose copy was open when the app stopped. Before, it opened and could be paid again. When that copy holds a payment the finished order does not hold, `resume()` refuses it with `SALE_FINISHED_ELSEWHERE_STORE_ORDER`, or with `PARKED_SALE_UNCHECKED` while a payment is in progress. It also refuses with `PARKED_SALE_UNCHECKED` while `orders` is `null`.
- When the app passes another `drafts` collection, or none, while a sale is open, finishing the sale or pressing New sale now removes the copy from the collection it was stored in. Before, that copy stayed. If that one removal fails, the copy is removed by the next till that starts with that collection and `orders`, without `autosave: false`; a copy stored under a session needs a till with a session.
