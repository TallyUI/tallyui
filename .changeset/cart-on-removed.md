---
'@tallyui/components': minor
---

`Cart` gains `onRemoved(removal)`, for WCPOS v2's "removed from cart" toast with Undo. It is called once after any of the Cart's own controls removes a line, fee or shipping row, with the row as it was just before; pass it to `sale.restore()` to put the row back. A refused remove does not call it.
