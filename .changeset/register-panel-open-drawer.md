---
'@tallyui/components': minor
---

`RegisterPanel` takes `onOpenDrawer` and passes it to its `MovementSheet`, so a host using the panel can open the cash drawer when a no sale is recorded. Without it, a no sale only records the row, as before.
