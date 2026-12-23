---
'@tallyui/components': patch
---

`RefundForm`: the confirm step no longer changes its amount while it is open. When another refund or a new store quote changes the refund, the step closes and the form says so, with both amounts when they differ and are final. The refund button also closes an open quantity keypad first, so the number typed there is in the refund before the step asks.
