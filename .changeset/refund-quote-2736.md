---
'@tallyui/components': minor
'@tallyui/pos': minor
---

RefundForm and RefundModal can take the store's refund quote (#2736). `onSelectionChange` reports the cashier's selection with a `selectionKey` from the new `refundSelectionKey` in `@tallyui/pos`. The caller prices it through the store and passes the result back as `quote`. A matching ready quote supplies the shown and submitted total, the line figures and the tax by rate. A loading, stale, refused or failed quote shows the local figure marked Estimate, and Confirm stays off. A failed quote offers Retry through `onRetry`. A ready quote whose lines are all stock-only confirms at 0. Without these props both components behave as before. `@tallyui/pos` gains the `RefundSelection`, `RefundQuote` and `RefundQuoteLine` types and `refundSelectionKey`.
