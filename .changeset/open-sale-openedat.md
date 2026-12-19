---
'@tallyui/pos': minor
---

`OpenSale` and `ParkedOrderSummary` carry `openedAt` (the order's `createdAt`, so an open sale ages from when it was opened, as WCPOS v2's open-orders list does, not from its last park) and `lines` (each line item's name and quantity, `[]` for a sale of fees or shipping only). Both are absent only on a parked draft whose data cannot be read. `OpenSaleTabs` renders as before.
