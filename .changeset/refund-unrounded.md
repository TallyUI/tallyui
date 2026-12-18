---
"@tallyui/core": minor
"@tallyui/pos": minor
---

`priceRefund` takes an optional fourth argument, `UnroundedRefundBasis`: each line's unrounded gross as the store holds it, the currency, and optionally what earlier refunds already took. With it, the cumulative amount refunded on the order's lines stays at or under the floor of the unrounded value of the units returned so far, and the refund that returns the last unit takes exactly what is left of what was paid. Without it, results are unchanged (TallyUI#2495).
