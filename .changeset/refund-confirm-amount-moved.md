---
'@tallyui/components': patch
---

`RefundForm`: the confirm step no longer changes its amount while it is open. When another refund or a new store quote changes the refund, the step closes and the form says so. It names both amounts when they differ and are final; it leaves them out when the order or the currency changed, and when the refund is stock only. The refund button also closes an open quantity keypad first, so the number typed there is in the refund before the step asks.
