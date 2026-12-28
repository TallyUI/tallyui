---
'@tallyui/connector-woocommerce': patch
---

An amount from WooCommerce that ends on half a cent is rounded up exactly. Before, some of them (5.015, 1.035) were rounded down, so an item without tax could read as having 0.01 of tax and could not be refunded. The total of an item, with tax, is the same as before.
