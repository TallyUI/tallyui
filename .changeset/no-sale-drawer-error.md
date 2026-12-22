---
'@tallyui/components': minor
---

`MovementSheet` now awaits a promise returned by `onOpenDrawer` after recording a no sale. If the drawer fails to open, the sheet stays open and shows the error so the cashier can try again without recording another no sale.
