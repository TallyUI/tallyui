---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A sale whose card payment the store could not capture, or may not have captured, now reads "Synced, not paid" in the orders list, and `captureNotPaid(order)` from `@tallyui/pos` tells a host not to print a paid receipt for it. A `payment_unverified` refusal names the card payment the store could not confirm.
