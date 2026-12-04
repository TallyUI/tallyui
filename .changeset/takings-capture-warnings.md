---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A card payment the store answered `payment_capture_failed` or `payment_capture_uncertain` for is no longer counted as taken: it leaves the drawer's expected figures, the takings, the closure totals and the sales report. An uncertain one shows in the register panel as "Card payments to check", with its count and amount (`toCheckLedgerRows`, `DrawerTerms.cardsToCheck`) (#1741).
