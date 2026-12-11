---
'@tallyui/connector-medusa': patch
---

A request that gets no response from the Medusa server now reads as offline. The admin GET, order edit, calculated prices, store settings and product sync requests tag a fetch rejection with `noResponse` from `@tallyui/core`, so `neutralFailureClass` answers `offline` instead of `null`. An abort or timeout passes through unchanged. Customers, orders, product edit, capabilities, sign-in and display signalling already turned a rejection into their own error and are unchanged.
