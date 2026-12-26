---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

A `Customer` can carry `username`, `role` and `modifiedAt`, and the WooCommerce connector fills them, together with the customer's tax ids. Creating a WooCommerce customer now also saves the billing and shipping address and the tax ids; before, they were dropped without a message. Because the connector now reads tax ids, picking a customer puts them on the sale, and a customer whose tax ids the till cannot take (more than ten, or a value over 64 characters) cannot be picked until the list is corrected.
