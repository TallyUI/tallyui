---
'@tallyui/components': patch
---

A 12- or 13-digit barcode scanned into the amount of `ChargeForm`, the fixed amount of `DiscountForm`, or the shipping or adjustment of `RefundForm` is normally no longer taken as an amount; a shorter code still can be. An amount above 9,999,999.99 (999,999,999 in a currency without decimals) is now refused whole, with the message "That number is too large. Nothing was changed." The limit is higher when the amount it belongs to is large: ten times the charge being edited, the shipping left to refund, or what is left of the order. Percentages keep their own rules.
