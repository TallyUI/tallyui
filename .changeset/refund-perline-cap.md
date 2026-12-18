---
'@tallyui/core': minor
'@tallyui/components': patch
---

With an unrounded basis, `priceRefund` and `RefundForm` now cap each line at its remaining paid amount when every earlier refund line includes `totalMinor` (#2705). Any excess is split by weight across the selected lines, preserving the order refund total. If any earlier amount is missing, the split stays unchanged.
