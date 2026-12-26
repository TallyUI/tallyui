---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

A `Customer` can carry `username`, `role` and `modifiedAt`, and the WooCommerce connector fills them, together with the customer's tax ids. Creating a WooCommerce customer now also saves the billing and shipping address and the tax ids; before, they were dropped without a message. Because the connector now reads tax ids, picking a customer puts them on the sale, and the till sends them with the order as type, value and country. An id's own label and its verification are not sent, so the order no longer gets them; before, the plugin copied both from the customer. A customer whose tax ids the till cannot take (more than ten, a type over 32, a value over 64 or a label over 255 characters, or the same id twice) cannot be picked until the list is corrected.
