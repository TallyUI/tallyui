---
'@tallyui/components': patch
---

When part of a sale has been paid and the remaining payment is only filled in, Back now opens the cancel-payment view instead of recording the payment and completing the sale. With `completeOnPaid`, the sale no longer completes by itself while a payment is only filled in.
