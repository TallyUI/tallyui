---
'@tallyui/pos': minor
'@tallyui/components': patch
---

Add `goneLineWayOut` and the `REOPEN_LINE_UNAVAILABLE_DISCARD` refusal. The Cart and Tender hints and `complete()`'s refusal now say “discard this sale and refund the customer” when the gone line can't be removed because it is the last line or the sale carries a coupon.
When a new payment prevents removal, the hints and `REOPEN_LINE_UNAVAILABLE_CANCEL` say to cancel the new payment first, then remove the item.
