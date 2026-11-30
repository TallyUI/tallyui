---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A late refund counts on the session that pays it out (#1537, ADR-080 amendment 5). When a refund's applied answer lands after its own session closed, while another session is open, that session's drawer hands the money over and now counts it.

- `pos_refunds` gains an optional `appliedSessionId`. Its schema goes from version 1 to 2 with an identity migration; `sessionId` is never rewritten.
- `submitOrderRefund` takes an optional `openSessionId`, the register session open now. Apps must pass it: it stamps `appliedSessionId` on an applied answer that lands while a different session is open. Without it a late refund counts on no session, as before.
- `deriveExpected`, the live expected, the close's approval gate and `till_expected` count an applied refund on `appliedSessionId ?? sessionId` (`refundCountingSession`).
- `DrawerTerms` gains a required field, `lateCashRefunds`, and the register side sheet shows it as "Late refunds".
- `writeClosure` lists each late refund in `breakdowns.late_refunds`, with its money by method, tax by rate and rounding, and keeps it out of the session's own tax rates, rounding and refund totals.
- The Z document adds `has_late_refunds`, `late_refunds` (with display fields and the new `late_refund` label) and `late_refund_note`, from the new exported `LATE_REFUND_NOTE`, which the closure sheet also shows.
