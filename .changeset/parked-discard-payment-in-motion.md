---
'@tallyui/pos': patch
---

`useParkedSales().discard` and `OrderManager.deleteParkedOrder` now refuse a parked sale that holds a payment in motion (a held or authorized card leg), rejecting with `PARKED_PAYMENT_IN_MOTION` and keeping the draft (desk ruling A3).
