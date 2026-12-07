---
'@tallyui/pos': patch
---

`complete()` refuses with the new `HOLD_CANCEL_UNFINISHED` while a capture-barred card leg still counts as taken, so a reopened sale whose hold cancel did not finish (the void threw, or the original's write failed) can no longer carry that hold onto its successor as money. Cancel payment again, then complete. (#1905) When the provider answers `already_captured` or `payment_recorded`, the hold is taken money: Cancel payment lifts the bar and the sale completes with it.
