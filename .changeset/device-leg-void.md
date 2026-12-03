---
'@tallyui/pos': patch
---

The till no longer voids an authorized or captured card-reader leg, and `removeTender` refuses to remove one that is pending or authorized. A reopened leg is never voided or removed at the till. The new optional `Payment.captureMode` records how the payment was taken and survives parking and resuming the sale. `collectTerminalLeg` sets it; a host that records a reader payment itself must pass the method's `capture.mode` as `addTender`'s `captureMode`, or the payment is judged as manual. Voiding a pending card-reader leg still does not cancel the reader.
