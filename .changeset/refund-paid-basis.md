---
'@tallyui/core': minor
'@tallyui/components': patch
---

priceRefund's unrounded basis takes an optional paidMinor, the order's line money (#2722). When what was paid is below the lines' exact unrounded gross, the difference is deducted before flooring, so each refund is what was paid less the exact value of the units kept, as the store's server prices it. Orders paid at or above their exact gross price as before.
