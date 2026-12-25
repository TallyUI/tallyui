---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A refund made in a register session that another till took over, or that was abandoned, is no longer lost: the next opening of that register on this till asks whether it was paid out, and that session's Z lists it. Type change for apps: `closureNumber` and `closedAt` of an `UnlistedRefund` are now optional, because such a session has no closure on this till. An app with its own opening screen must not print them unchecked.
