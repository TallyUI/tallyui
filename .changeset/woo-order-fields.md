---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

An order read from the store can carry `modifiedAt`, `completedAt` and `customerNote`, and the WooCommerce connector fills them. The WooCommerce connector now also sorts the order list: by date, last change, order number, status, customer, total and payment method, in both directions. Number sorts by the order's id and customer by the customer's id, not by a name or a custom order number.
