---
'@tallyui/pos': minor
'@tallyui/core': patch
'@tallyui/components': patch
---

The till sends order.create 16 for a sale with a part quantity, as stored and never rounded, and stores it in pos_orders schema 32 (identity migration).
finalize refuses a part-quantity sale unless the store declares `decimalQuantity` and order.create 16, and refuses it with any coupon.
Whole-number sales send the same bytes as before.
Core exports `isWireQuantity`, and a NaN quantity is reported as not a finite number.
