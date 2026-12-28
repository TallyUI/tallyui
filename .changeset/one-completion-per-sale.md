---
'@tallyui/pos': minor
---

A sale could be stored twice if the till was opened again while its save was still running. The till now waits for that save. A parked sale that is still being saved can no longer be resumed or discarded.
