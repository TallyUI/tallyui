---
'@tallyui/core': patch
'@tallyui/components': patch
---

priceRefund no longer refunds more than was paid on lines worth under one minor unit per unit when the unrounded basis has no refundedMinor (#2686): without refundedMinor no refund gets the one-minor-unit minimum.
