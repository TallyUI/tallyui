---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A refund made in a register session that another till took over, or that was abandoned, is no longer lost: the next opening of that register on this till asks whether it was paid out, and that session's Z lists it. Type change for apps: `closureNumber` and `closedAt` of an `UnlistedRefund` are now optional, because such a session has no closure on this till. An app with its own opening screen must not print them unchecked. For the same reason `closure_number` can be missing in a row of the Z's `noted_late_refunds`: check your print templates. Also fixed: a refund that was answered while another register was open on the same till is on that register's Z, and the opening no longer asks about it, where "Not yet" counted it a second time.
