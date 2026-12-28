---
'@tallyui/connector-woocommerce': minor
'@tallyui/core': patch
---

A WooCommerce refund is refused when the store already gave back so much for an item that it would be refunded for more than it cost, apart from one minor unit for the net and one for each tax rate per earlier refund, which rounding can take. This holds for every app, also one that does not pass `partQuantities`. The message says how much is left for that item. With this limit in place an app may pass `partQuantities: true` to `wooRefundToStore`, but only while the store's `decimalQuantity` capability is 1, read afresh for each refund. The refund sums refuse a stored quantity above the safe integers.
