---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

Add an optional `orderPay` connector surface and capability: the WooCommerce connector (WCPOS 2.0.7 and up) reads an order's pay link and says whether the till can send it to the store's order-pay page, with the order key kept out of every log, error and serialised form.
