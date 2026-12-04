---
'@tallyui/pos': minor
---

A sale a store admin rejected (`platform_error` with `data.platformCode: 'TALLY_ADMIN_REJECTED'`) is terminal: `isRequeueableOrder` answers false, `requeue()` skips it, and OrdersList offers no Retry. The cashier settles it with the host's Mark handled (`useOrderOutbox().markAttentionHandled`) and rings a new sale if the customer still wants the goods.
