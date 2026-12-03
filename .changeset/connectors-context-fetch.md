---
'@tallyui/connector-medusa': patch
'@tallyui/connector-vendure': patch
'@tallyui/connector-shopify': patch
---

Every request goes through `SyncContext.fetch` when the host passes one (it was ignored on `@tallyui/connector-medusa`, `@tallyui/connector-vendure` and `@tallyui/connector-shopify`). This includes Medusa's customer search, create, get and update, and the capability re-read on Medusa and Vendure.
