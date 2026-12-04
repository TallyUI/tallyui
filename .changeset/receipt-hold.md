---
'@tallyui/pos': minor
---

Add `receiptHold` so hosts can wait for the store's answer before printing a receipt for a server-captured payment.
On a sale with a server-captured leg, `receiptHold` also answers `not_paid` for a `payment_capture_*` warning that is malformed.
