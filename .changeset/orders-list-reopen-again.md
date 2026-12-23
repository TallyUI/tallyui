---
'@tallyui/components': minor
---

`OrdersList` has a new optional `heldSaleIds`: the ids of every sale the till still holds, the parked sales and the sale in the cart. With it, a refused sale that was reopened and whose parked copy was then discarded offers Reopen again, so a sale whose coupon can no longer be carried can be reopened without it from the list. Leave the cart's sale out and the row could offer a second copy of a sale that is still open. Without the prop nothing changes.
