---
'@tallyui/pos': minor
'@tallyui/components': minor
---

For a paid reopened sale whose unavailable items require discarding it, `closeSale()` now refuses and asks for a pay-back. Use `discardPayBack()` to preview the full pay-back and `discardAndPayBack()` to record it on the refused original through the new `orders` option before clearing the sale. The discarded original leaves the Z and drawer expectation, while its owed card refunds stay listed (#1895).

Cart and Tender offer a “Discard and pay back” button with a confirmation listing each amount to return, and the host-placed `PaidBackToast` keeps terminal refund instructions visible until dismissed.
