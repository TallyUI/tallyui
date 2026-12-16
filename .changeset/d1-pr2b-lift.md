---
'@tallyui/pos': minor
'@tallyui/connector-woocommerce': minor
---

A sale with a part quantity can take coupons: `finalizeOrder` no longer refuses it (`PART_QUANTITY_COUPONS` is kept but deprecated), the till sends it at order.create 16 with its coupons, and the WooCommerce transport sends each line's price as the unit price less its per-unit cut, rounded half-up to six places, and never below 0.
