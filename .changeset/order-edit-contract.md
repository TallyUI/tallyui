---
'@tallyui/core': minor
'@tallyui/pos': minor
---

`@tallyui/core`: add the optional `orderEdit` connector surface (ADR-100): one stored-order field per call, compare-and-set, never queued or forced; with `decideOrderEdit` and the status guard.

`@tallyui/pos`: add `orderEditLock`: why a stored order's Edit tab is locked (offline, storage, `held` while this till's live or parked sale holds the reopened order, or `reopen` while a reopened sale is still unsent).

`@tallyui/core`: `decideOrderEdit` takes the connector's `fields` as an optional third argument and refuses a change to an unlisted field, or an unlisted compound address part, as `invalid`.

`@tallyui/pos`: `useSale().holdsStoreOrder(orderId, { ignoreReceipt: true })` leaves out the live sale while its receipt shows, for the order-edit lock; without the option it is unchanged.
