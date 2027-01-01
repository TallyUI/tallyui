---
"@tallyui/pos": patch
---

A sale whose carried coupon no longer applies takes no payment, and a card payment already in progress on it can be reached.

A sale reopened after the store refused its coupon carries the coupon's amount. When its lines or customer change, that amount no longer applies. `startTender` already refused such a sale, but a change made on the payment screen still let a payment in, on a sale that then could not complete. Now `addTender` and `setTender` refuse it with the same sentence, and the payment screen shows that sentence as soon as the change is made. Putting the change back lets the payment in again.

`startTender` also refused when such a sale held a card payment in progress, so the payment could not be checked or cancelled. Now the payment screen opens on it and takes no new money.

Without a card reader, a card charged on a separate terminal after the sentence is shown is refused when it is recorded. Put the change back, then record it.
