---
'@tallyui/core': minor
'@tallyui/pos': patch
---

order.create 16 carries a fractional line quantity on the 10^-6 grid, checked by the server shape and version gate. The quantity helpers (`QUANTITY_PLACES`, `isValidQuantity`, `lineGrossMinor`, `addQuantities`) now live in core; `@tallyui/pos` re-exports them unchanged.
`parseCommandResult` and `knownWarnings` take an optional `orderCreateVersion`: a fractional `insufficient_stock` quantity is kept only when it is 16 or more, so a host replaying a v16 result passes the version it sent.
`isValidQuantity` no longer accepts a quantity that rounds to zero units.
The till does not send 16 yet.
