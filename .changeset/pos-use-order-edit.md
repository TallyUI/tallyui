---
'@tallyui/pos': minor
---

`useOrderEdit` wires a connector's `orderEdit` (ADR-100) to `OrderEditForm`: rows from the edit snapshot, one `update` per save, the `orderEditLock` lock, and a re-read of the order with `getOrders` after a save on the customer, an address or the status, so the View tab shows the store's recalculated totals.
