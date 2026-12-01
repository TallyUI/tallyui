---
'@tallyui/pos': minor
---

Reports: `SalesFigures.whereSold.channel` splits gross into in-store and online rows (WCPOS v2 "Where sold"). `ReportOrder.inStore` marks an order rung in store; `reportOrderFromStoreOrder` takes an `inStore` option and defaults to WooCommerce's `createdVia` of `woocommerce-pos`.
