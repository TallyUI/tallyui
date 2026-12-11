---
'@tallyui/connector-woocommerce': patch
---

A request that gets no response from the WooCommerce store now reads as offline. Closures, register session approval, payment methods, receipt templates, catalogue and coupon reconcile, the reconcile feed, registers, the product pull and product sync tag a fetch rejection with `noResponse` from `@tallyui/core`, so `neutralFailureClass` answers `offline` instead of `null`; the error is a `NoResponseError` (`code: 'network'`) with the original as `cause`. An abort or timeout passes through unchanged. The command transport, customers, order edit, store settings, capabilities and the payment methods' store-currency read already turned a rejection into their own result and are unchanged.
