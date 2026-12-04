---
'@tallyui/pos': minor
---

A sale a store admin rejected (`platform_error` with `data.platformCode: 'TALLY_ADMIN_REJECTED'`) is terminal: `isRequeueableOrder` answers false, `requeue()` skips it, and OrdersList offers no Retry. `adminRejected(order)` and `TALLY_ADMIN_REJECTED` are exported from the pos-order module.
