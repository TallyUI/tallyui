---
'@tallyui/pos': minor
'@tallyui/components': patch
---

`useRegisterSession` now returns `lastCountHeldCashMinor`, the cash still held from sales left out of the last closure. When no opening float is configured, `OpenRegisterCard` deducts that cash from the last count so it no longer shows or stores a false opening variance.

`openSession` takes an optional `lastCountHeldCashMinor`: the amount the expected float was worked out with. If it no longer matches the till's records, `openSession` stores nothing and throws `RegisterHeldCashChangedError`, and the card asks for a recount. Callers that leave it out are not checked.
