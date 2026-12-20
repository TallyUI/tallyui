---
'@tallyui/core': minor
'@tallyui/pos': minor
---

A refund whose answer never arrived can be read from the store before it is sent again. `submitOrderRefund` takes an `OrderRefundTransport`, a `CommandTransport` with an optional `readRefund`. When a connector gives it, a pending refund is sent again only after the store says it has no such refund, and another refund of the same order is refused with `RefundAnswerPendingError` until the first one is settled. A refund that the read finds with another total than the till asked for stays pending. A transport without `readRefund` works as before. Core gains the `OrderRefundReading` type for the read's answer.
