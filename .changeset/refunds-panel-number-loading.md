---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The Refunds panel shows a refund's order by its store number even when the order was placed outside the report period, where it used to show the internal order id (#2102). `ReportRefund` gains an optional `orderReference`. `useStoreRefundsInRange` now fetches each page's parent orders whenever the connector has `getOrders`, with or without a scope, and sets `orderReference` from the order's `reference`. Without a scope, a failed lookup only leaves the number out and the read carries on. With a scope, a failed lookup still stops the read, as before.

`SalesCardPanel` gains `refundsLoading` (#2103). While it is true, the Refunds panel reads "Still loading refunds for this range", hides Export CSV and disables Print report, as WCPOS v2 does. A host reading refunds with `useStoreRefundsInRange` passes `refundsLoading={progress !== null}`, which is true only while the read runs (`complete` stays false after a failed read).
