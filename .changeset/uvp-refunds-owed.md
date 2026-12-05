---
'@tallyui/pos': minor
---

The register keeps a "Refunds owed" figure, the count and amount of legs a reopened unknown_variant sale paid back as terminal_refund_owed: live in deriveDrawerTerms (terminalRefundsOwed), frozen in the closure as terminal_refunds_owed, read by closureFigures and shown on the Z, apart from card payments to check. A leg paid back to 0 is left out of the drawer ledger. Sessions without a pay-back are unchanged.
Takings by method and the sales report leave it out too.
