---
'@tallyui/components': patch
---

A 12- or 13-digit barcode scanned into the amount of `ChargeForm`, the fixed amount of `DiscountForm`, or the shipping or adjustment of `RefundForm` is normally no longer taken as an amount; a shorter code still can be. An amount above 9,999,999.99 is now refused whole, with the message "That number is too large. Nothing was changed." The limit counts minor units, so it is 999,999,999 in a currency without decimals and 999,999.999 in one with three. The limit is higher when the amount it belongs to is large: ten times the charge being edited, the shipping left to refund, or the order's total for an adjustment. Percentages keep their own rules.
