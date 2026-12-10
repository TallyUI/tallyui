---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The Sales room's Refunds card now opens a panel, as the other cards do. `SalesCardPanel` takes `card="refunds"` and lists the period's refunds under Order, Time, Reason and Amount, with a Refunded total row. Export CSV names the file `sales-refunds-<from>-<to>.csv`. A new `refundTime` prop words each refund's time in the store's zone; without it the time reads Unknown.

To feed it, `salesFigures` now sets `figures.refunds.rows`, the period's dated refunds in the order given. `ReportRefund` gains an optional `reason`, and `useStoreRefundsInRange` carries a store refund's reason through when it is not blank. Figures a host builds itself without `rows` show an empty panel.

Hosts choose which cards open a panel: add `'refunds'` to that list to show it.
