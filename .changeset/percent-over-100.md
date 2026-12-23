---
'@tallyui/components': patch
'@tallyui/pos': patch
---

In percent entry, a digit that would take the percent past 100 is now ignored, so typing 1, 2, 5 leaves 12 % instead of offering the whole rest. A percent over 100 that a host sets another way is refused, and is never read as the whole amount.
