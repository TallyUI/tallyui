---
'@tallyui/pos': minor
'@tallyui/components': minor
---

`closureDrawerLedger(closure)` reads a written closure's cash terms (float, cash sales and refunds, late cash refunds, paid in, paid out, expected, counted) for WCPOS v2's eod-3 drawer ledger. It gives null when a term is unreadable or the terms do not add up to the expected cash.

`ClosureSheet presentation="side"` lists WCPOS v2's Drawer ledger under the cash hero (Float, Cash sales, Cash refunds, Paid in, Paid out, Expected, Counted, from `closureDrawerLedger`) and heads the non-cash tenders "Other tenders". The dialog presentation is unchanged.
