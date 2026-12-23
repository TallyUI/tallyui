---
'@tallyui/components': patch
---

A 12- or 13-digit barcode scanned into an open price or stock cell of the products table or the product edit sheet is normally no longer sent to the store as a number; a shorter code still can be. A typed stock count above 9,999,999 or below -9,999,999, or a price above both 9,999,999.99 and ten times the stored price, is now refused whole, with the message "That number is too large. Nothing was changed." For a sale price, the stored price is the larger of the stored sale and regular prices. A stored value that is already over the limit can stay as it is.
