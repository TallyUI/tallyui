---
'@tallyui/pos': patch
---

Counting and closing the register now wait for a sale that is still being saved after its screen was left, for at most as long as the till itself waits for the save. The order used to land after the closure and was missing from that report's sales total.
