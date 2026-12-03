---
'@tallyui/pos': patch
---

A payment whose stored `captureMode` is not a string (a number, boolean or object, for example in a corrupted parked sale) is now kept as `'unknown'` and judged as a card-reader leg, so the till no longer voids it once authorized or captured. Only a missing or `null` mode still means manual.
