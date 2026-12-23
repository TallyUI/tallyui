---
'@tallyui/components': patch
---

A barcode scanned into an open quantity, price or stock count keypad is no longer saved as a number. A typed quantity above 999,999, a stock count above 9,999,999, or a price above both 9,999,999.99 and ten times the stored price is now refused whole, with the message "That number is too large. Nothing was changed." The same price limit applies to the cart line's Price form and to the Regular Price in its Edit form. The − and + buttons and the quick discounts have no limit.
