---
'@tallyui/components': patch
---

`OrderDetailLineItem` gains an optional `originalUnitPrice`, a formatted string. When it is given with a `unitPrice` and differs from it, the order view draws it struck through and muted, as WCPOS v2 does for a discounted line. On a wide window it sits above the unit price in the Price column. On a phone it follows the unit price in the line's sub-line. The host formats the value; the component computes nothing (ORDER-LINE-ORIGINAL-UNIT-PRICE).
