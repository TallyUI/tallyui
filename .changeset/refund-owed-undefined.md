---
'@tallyui/core': patch
---

A refund answer with `owed: undefined`, or an owed part with `message: undefined`, reads as if the field were left out. A connector that runs inside the app can hand over such an object, and the till used to refuse the whole answer, which left the refund waiting although the store had made it.
