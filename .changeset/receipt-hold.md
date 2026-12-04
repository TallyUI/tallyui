---
'@tallyui/pos': minor
---

Add `receiptHold` so hosts can wait for the store's answer before printing a receipt for a server-captured payment.
On a sale with a server-captured leg, `receiptHold` answers `not_paid` when the stored warnings are malformed or carry a capture code in any case; a capture warning holds a receipt whatever the legs.
