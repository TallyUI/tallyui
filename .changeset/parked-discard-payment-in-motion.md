---
'@tallyui/pos': patch
---

`useParkedSales().discard` and `OrderManager.deleteParkedOrder` now refuse a parked sale that holds a payment in motion (a held or authorized card leg), rejecting with `PARKED_PAYMENT_IN_MOTION` and keeping the draft (desk ruling A3).
`OrderManager.newOrder` and `OrderManager.resumeOrder` now refuse to replace the active sale with `ACTIVE_SALE_HAS_PAYMENT` if it holds unlocked captured money or a pending or authorized payment, leaving both the active sale and any parked draft unchanged.
