---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

A `Customer` can carry `username`, `role` and `modifiedAt`, and the WooCommerce connector fills them. Creating a WooCommerce customer now also saves the billing and shipping address and the tax ids; before, they were dropped without a message. The connector still does not read a customer's tax ids back: a customer just created with tax ids comes back without them, and an app that then saves a tax id list replaces the ones in the store.
