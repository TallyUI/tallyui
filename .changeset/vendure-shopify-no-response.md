---
"@tallyui/connector-vendure": patch
"@tallyui/connector-shopify": patch
---

A store that does not answer now reads as offline. On Vendure, the shared Admin API `gql` helper and the product sync's own `gql` rethrow a fetch rejection as a `NoResponseError` (`code: 'network'`, the original as `cause`). Shopify's product pull and its three sync fetches do the same. An abort passes through unchanged.

Every Vendure call through `gql` sees the new error: products, orders, order edits, global and store settings, reconcile, variant feeds and customers. Orders, settings, reconcile and feeds pass it through, so they read as offline. Customers keep their `network` code. Store settings and the order-edit transition back wrap it in their own error. In both wrapped cases the message is now "No response from the store" instead of the browser's "Failed to fetch".
