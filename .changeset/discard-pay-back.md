---
'@tallyui/pos': minor
---

For a paid reopened sale whose unavailable items require discarding it, `closeSale()` now refuses and asks for a pay-back. Use `discardPayBack()` to preview the full pay-back and `discardAndPayBack()` to record it on the refused original through the new `orders` option before clearing the sale. The discarded original leaves the Z and drawer expectation, while its owed card refunds stay listed (#1895).
