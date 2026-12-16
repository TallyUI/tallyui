---
'@tallyui/core': minor
---

WooCommerce coupon recalculation on a sale with a fractional line quantity follows WooCommerce's own discount steps: limited coupons apply part of a unit, items sort by WooCommerce's price key, fixed-product and fixed-cart amounts keep fractional cents, and the remainder adds whole cents. Sales where every quantity is a whole number are unchanged.
