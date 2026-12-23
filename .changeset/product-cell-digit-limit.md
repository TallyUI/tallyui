---
'@tallyui/components': patch
---

A 12- or 13-digit barcode scanned into an open price or stock cell of the products table or the product edit sheet is normally no longer sent to the store as a number; a shorter code still can be. A typed stock count above 9,999,999 or below -9,999,999, or a price above both 9,999,999.99 (999,999,999 in a currency without decimals) and ten times the stored price, is now refused whole, with the message "That number is too large. Nothing was changed." For a sale price, the stored price is the larger of the stored sale and regular prices. A stock count already over the limit in the store can stay as it is, or be corrected to any count up to its own size.
