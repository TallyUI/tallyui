---
'@tallyui/pos': minor
---

`reopenRefusedOrder` takes an optional `variantGone` catalogue lookup: on an `unknown_variant` reopen, a line whose variant is gone comes back marked `unavailable`, and `complete()` refuses with `REOPEN_LINE_UNAVAILABLE` until it is removed.
