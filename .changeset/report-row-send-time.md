---
"@tallyui/pos": patch
---

The till's sales report shows a sale that was sent again after a wrong clock on the day the store has it.

When a store refuses a sale because its time is wrong, Retry sends it with the time of the Retry. The store's reports showed it on that day, but `reportOrderFromPosOrder` still dated it by the wrong first time, so the two reports disagreed. The report row now takes the time that was sent. The receipt, the register close and the order of the list keep the first time, and every other sale is dated as before. **If your app picks orders by `createdAt` before it maps them, also pick those whose `sendAt` is in the period**, or such a sale is on no day of the report.
