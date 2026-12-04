---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

`ServerCapabilities.decimalQuantity?: 1` (ADR-091): the server accepts a fractional line quantity and the store wants fractions. The WooCommerce connector sets it when the store's `decimal_qty` is on and the store is on stock WCPOS 2.0.7 or later (order.create 14); nothing reads it yet, so quantities stay whole numbers.
