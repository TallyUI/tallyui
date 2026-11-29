---
"@tallyui/pos": minor
"@tallyui/components": patch
---

`sale.voidRefusal(paymentId)` returns why `voidTender` would refuse a payment now, read from the live sale; `voidTender` runs the same check. The tender ledger and the cancel-payment view use it at the press, so the host's `beforeVoid` never journals a void the core refuses, even when the sale changed after the render. In development, passing `beforeVoid` without `afterVoid` warns once.
