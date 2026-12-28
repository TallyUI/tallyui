---
'@tallyui/connector-woocommerce': patch
---

An amount from WooCommerce that ends on half a cent is rounded up exactly, from the store's own text. This is how WooCommerce itself shows such an amount: `wc_price` rounds it half up to the store's number of decimals. Before, some of them (5.015, 1.035) were rounded down, so an item without tax could read as having 0.01 of tax and could not be refunded. An item's net can therefore read 0.01 higher than before and its tax 0.01 lower; its total, with tax, is the same as before.
