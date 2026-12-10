---
'@tallyui/pos': patch
---

A sale the store refused with `tender_mismatch`, `overpaid`, `underpaid` or `invalid_quantity` is no longer requeueable (#1925). The payload alone decides each of these on every server that sends one, so a resend would only be refused again, and the orders list no longer draws Retry for them. `isRequeueable` and `isRequeueableOrder` return false for these codes.
