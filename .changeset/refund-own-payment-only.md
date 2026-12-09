---
'@tallyui/components': minor
---

`RefundForm` and `RefundModal` take `originalMethod.only`: the refund goes to the order's own payment alone, with no cash option and no cash rounding, and it cannot be confirmed when that payment is unavailable; an order with cash rounding is refused in that mode.
