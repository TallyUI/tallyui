---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A till can close over the variance threshold while the store is unreachable, for an ordinary close and for one that leaves a held page sale out. When the close's own approval request fails because the store cannot be reached, the host's `approve` returns the approver with that error as `storeUnreachable`. `RegisterCount` passes it to `closeSession`, which then closes without the store's proof, but only when core's `neutralFailureClass` calls the error offline. The store refuses the closure later, and the existing reapproval (ADR-082 decision 7) asks again once the till is live. Nothing new is stored.
