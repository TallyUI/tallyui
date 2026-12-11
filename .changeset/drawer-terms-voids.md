---
'@tallyui/pos': minor
---

`DrawerTerms` gains an optional `voids` count, set by `deriveDrawerTerms`. It counts the session's standing voids: its `void` register movements that are not themselves voided. This is the figure for WCPOS v2's till strip "N voids". A void that another void reverses does not count, and nor does a void from another session. No total or `expected` figure changes.
