---
'@tallyui/pos': minor
---

A server-capture card leg taken before 6.11 (its id is not a UUID) can't be sent, because the store verifies the collect's id. `complete()` now refuses it with `SERVER_LEG_BEFORE_UPDATE`, and `voidTender` voids it, so the cashier refunds it with the card provider, voids it, and takes the card again.
