---
'@tallyui/pos': minor
---

Export `useClosureRows`, the Closures room's data hook: it pages `connector.closures.list` 50 at a time, merges the store's closures with this device's (a pending local closure wins), fills pages for a cashier filter, reads corrections for corrected closures three at a time, and reports `loading | ready | unavailable | denied | error`. Without `connector.closures` it lists today's local closures for the bound register. Also export the pure `mergeClosureRows` and `storeClosureOf`, and the `ClosureListRow` type.

Pass the optional `storeId` to exclude store closures that name a different store.
