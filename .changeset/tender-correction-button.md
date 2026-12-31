---
"@tallyui/pos": minor
"@tallyui/components": minor
---

New component `SalePayments`: the payments of a finished sale, with a "Change payment method" button on each one that was recorded by hand and may still be changed. It says why a change was refused, and shows a change the store has not confirmed with "Check again". Place it in the `paymentSlot` of `OrderDetail`, or on your own sale screen.

The order outbox now looks by itself for a change of payment method that waits for the store's answer: when it opens, after each change, and then at growing intervals up to five minutes. It only reads, and records only a yes. It needs the `tenderCorrection` option to be there when the outbox opens.
