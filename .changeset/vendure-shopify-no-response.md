---
"@tallyui/connector-vendure": patch
"@tallyui/connector-shopify": patch
---

A store that does not answer now reads as offline. Product pulls and syncs on Vendure (both `gql` helpers) and Shopify (the product pull and the three sync fetches) rethrow a fetch rejection as a `NoResponseError` (`code: 'network'`, the original as `cause`); an abort passes through unchanged. Vendure customer calls keep their `network` code, with the message "No response from the store".
