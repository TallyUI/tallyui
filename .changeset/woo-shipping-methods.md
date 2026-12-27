---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

A connector can list the store's shipping methods with the new optional `shippingMethods(context)`, and the WooCommerce connector does. Pass the list to `Cart` or `ChargeForm` as `shippingMethods`, and the shipping form shows its Shipping Method select. The read is online only and rejects when the store cannot be read, so an app can keep the list it has.
