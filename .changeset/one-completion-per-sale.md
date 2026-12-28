---
'@tallyui/pos': patch
---

A sale could be stored twice if the till was opened again while its save was still running. The till now waits for that save.
