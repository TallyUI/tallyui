---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A report's refund figure says what it left out. `salesFigures` takes `unscopedRefunds` (the number of `unscoped` refunds from `useStoreRefundsInRange`) and `unreadableRefundOrders` (the number of its `unreadableOrders`). The Refunds card and its panel then say "2 refunds could not be matched to this report and are not counted" and "1 order with a refund could not be read", and the card no longer says that there are no refunds while either count is above zero. `salesSummaryTable` adds the unmatched refunds to its row Refunds not counted. No amount changes. An app that reads refunds with `useStoreRefundsInRange` must pass both counts: without them the card, the panel and the summary say nothing about these refunds.
