---
'@tallyui/core': minor
'@tallyui/connector-medusa': minor
---

`StoreOrder` gains optional `billingAddress` and `shippingAddress` fields (`CustomerAddress`), which hold the order's own addresses as the store records them. A field is absent when the store has no address or the connector does not read it; it is never an empty object. `StoreOrder.shipping`, the order's shipping charges, is unchanged.

`toMedusaStoreOrder` maps Medusa's `billing_address` and `shipping_address`, and the Medusa orders connector now asks for both whenever it lists or reads orders. The WooCommerce and Vendure connectors do not map addresses yet.
