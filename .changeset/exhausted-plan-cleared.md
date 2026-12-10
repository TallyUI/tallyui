---
'@tallyui/pos': patch
'@tallyui/components': patch
---

The tender reducer now clears an even or fixed split plan once it has no legs left: its last leg is taken (even while a balance is still due), or the balance reaches 0 first. Reopening Split then offers Pick items again instead of a plan with nothing left to pay (#2050). An items plan is kept as before. A void or declined leg after that no longer brings the plan back: the entry pre-types the balance, which equals the plan's last share when one leg is voided.
