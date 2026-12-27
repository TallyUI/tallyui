---
'@tallyui/core': minor
'@tallyui/components': minor
---

`RefundForm` and `RefundModal` take `partQuantities`, to refund part of a unit such as 0.5 of a line of 2.5. Pass it only for a store that books part quantities in a refund. Without it, an order with a part quantity now shows a message instead of crashing the form. `QuantityKeypad` takes `allowDecimal` for up to six decimal places, and `@tallyui/core` exports `formatQuantity`.
