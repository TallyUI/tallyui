---
'@tallyui/pos': patch
---

With the store's `preventOverselling` on and `stockFor` given, `useSale().restore()` (Undo of a removed line) checks the stock as `setQuantity` does: a line the stock no longer covers is refused with the stock message, and a line that goes on backorder warns.
