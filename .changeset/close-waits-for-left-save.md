---
'@tallyui/pos': patch
'@tallyui/components': patch
---

Counting and closing the register now wait for a sale that is still being saved after its screen was left, for at most as long as the till itself waits for the save and never longer than a minute. The order used to land after the closure and was missing from that report's sales total. The message says what to do when the sale is no longer on the screen, and the overdue banner in `RegisterColumn` now shows it when "Close register" is refused.
