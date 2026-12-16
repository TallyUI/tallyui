---
'@tallyui/pos': patch
---

A sale counts once on a session's expected figures and its Z when its stored order, the live sale or its parked draft are present together: the stored order first, then the live sale, then the draft. `sale.registerView()` now returns `saleId`, and `useRegisterSession`'s `liveSale` getter accepts it.
