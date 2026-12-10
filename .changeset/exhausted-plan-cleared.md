---
'@tallyui/pos': patch
'@tallyui/components': patch
---

The tender reducer now clears an even or fixed split plan once its last leg is taken (`tender-recorded`), even while a balance is still due, so reopening Split offers Pick items again instead of a plan with nothing left to pay (#2050). An items plan is kept as before. A void after the last leg no longer brings the plan back: the entry pre-types the balance, which is the voided share.
