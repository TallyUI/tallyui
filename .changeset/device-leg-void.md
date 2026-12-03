---
'@tallyui/pos': patch
---

The till no longer voids an authorized or captured card-reader leg, and `removeTender` refuses to remove one that is pending or authorized. A reopened leg is never voided or removed at the till. The new optional `Payment.captureMode` records how the payment was taken and survives parking and resuming the sale.
