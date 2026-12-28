---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/components': minor
'@tallyui/connector-woocommerce': minor
---

On WooCommerce, a refund that waits to be sent again is no longer sent when the order has had another refund in the meantime. It is marked as not sent, and the order is free for a new refund. A refund that is parked for a manager stays parked. `submitOrderRefund` has a new outcome for this, `refunded_since`, which an app must show: the refund may still be owed. The new `RefundNotSentNotice` shows it, and also tells the cashier when nothing was sent because the order could not be read.
