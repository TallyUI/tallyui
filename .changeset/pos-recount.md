---
'@tallyui/pos': minor
---

Recount a store Z closure (ADR-093), as v2 does: `recountTenders` (cash, then every settled expected or counted tender, correction-only ones included), `recountCounted` (every tender typed, minor units at the currency's digits), `recountReason` (required, trimmed, at most 500 code points), `recountApproval` (approval fields hidden only for a real cashier with `manageClosures`), `settledOf` (settled drawer figures over the corrections), `useClosureRecount` (replay-safe correction id; credentials never kept) and `useStoreClosure` (one closure with its corrections, by id or the register's last).
