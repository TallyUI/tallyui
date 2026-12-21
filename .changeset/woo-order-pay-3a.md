---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

A WooCommerce cash-on-delivery payment now reads as cash. A payable order-pay reading carries `drawerMethodIds`, the page's methods whose money goes in the till's drawer: the store's enabled cash methods other than `pos_cash`, which the pay page drops.
