---
'@tallyui/pos': minor
'@tallyui/components': patch
---

`useRegisterSession` now returns `lastCountHeldCashMinor`, the cash still held from sales left out of the last closure. When no opening float is configured, `OpenRegisterCard` deducts that cash from the last count so it no longer shows or stores a false opening variance.
