---
'@tallyui/components': patch
---

RegisterPanel `presentation="side"` lists each paid in, paid out and no sale under its line in the Expected ledger, with its reason, amount and Undo, and no longer draws the "Paid in / out" toggle (a blind side sheet keeps it, since it has no ledger). Paid in and paid out still start from the side sheet's tiles; the dialog presentation is unchanged.
