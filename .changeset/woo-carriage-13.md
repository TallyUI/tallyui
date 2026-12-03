---
'@tallyui/connector-woocommerce': minor
---

Stock WCPOS 2.0.7+ stores with exclusive prices advertise order.create 13. The connector declares no exemption-reason capability, so the till never sends a staff-only reason to WooCommerce and the bytes stay 12's.
