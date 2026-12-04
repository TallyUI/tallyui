---
'@tallyui/pos': patch
---

`isValidQuantity(q, true)` accepts every six-place quantity up to the safe-integer cap; it refused about half of them from 16384 upward (e.g. 16384.000015).
