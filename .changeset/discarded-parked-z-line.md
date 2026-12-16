---
'@tallyui/pos': minor
---

The Z names each discarded parked sale whose money it holds, and each one discarded in that session: `breakdowns.discarded_parked_sales` (read by `closureFigures().discardedParkedSales`, printed by the closure document as "Discarded parked sale <id>"). The amounts are already in the tenders; the line explains them.

Host contract for `discardWithApproval`: TallyUI records `approvedBy` (and `approvedByName`) as the host's claim and checks nothing. The host decides who may approve a discard and verifies that person before it calls `discardWithApproval`, as it does for a close variance.

Pruning: a discarded parked draft is kept so its money stays on the register report. A host may remove it only after every Z that names it is frozen and stored, never when close is pressed.
