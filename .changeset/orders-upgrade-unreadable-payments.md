---
'@tallyui/pos': patch
---

The order store's upgrade to schema 40 no longer fails on a stored order whose `payments` is not a list. One such order would have kept the till from opening. The order is kept as it is and is not counted for another session.
