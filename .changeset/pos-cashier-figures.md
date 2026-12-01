---
'@tallyui/pos': minor
---

Reports: `SalesFigures.cashiers` groups gross by the cashier each order records (WCPOS v2 "Cashiers"); orders with none share the `''` row. `ReportOrder.cashierId` carries a till order's `cashierRef` or a store order's `cashierId`.
