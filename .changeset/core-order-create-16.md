---
'@tallyui/core': minor
'@tallyui/pos': patch
---

order.create 16 carries a fractional line quantity on the 10^-6 grid, checked by the server shape and version gate; the quantity helpers now live in core with a new `isWireQuantity`.
`isValidQuantity` no longer accepts a quantity that rounds to zero units.
The till does not send 16 yet.
