---
'@tallyui/connector-woocommerce': patch
'@tallyui/core': patch
---

A WooCommerce refund is refused when the store already gave back so much for an item that it would be refunded for more than it cost, apart from the few cents that rounding can take. This holds for every app, also one that does not pass `partQuantities`. The message says how much is left for that item.
