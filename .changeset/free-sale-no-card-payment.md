---
'@tallyui/pos': patch
---

A sale with a total of 0 that is started with card no longer keeps a card payment of 0.00 on the till's order. It completes with no payment, as a free sale started with cash does.
