---
"@tallyui/pos": minor
"@tallyui/components": patch
---

`sale.voidRefusal(paymentId)` returns why `voidTender` would refuse a payment now, read from the live sale; `voidTender` runs the same check. The tender ledger checks it at the press and the cancel-payment view before each leg's `beforeVoid`, so the host's `beforeVoid` never journals a void the core refuses, even when the sale changed after the render. In development, passing `beforeVoid` without `afterVoid` warns once.
