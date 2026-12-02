---
'@tallyui/components': minor
---

New `SaleWarningToast`, WCPOS v2's backorder warning toast: mount it once beside `AddedToCartToast` with `warning={sale.warning}`, and each new warning shows "Shirt will be backordered" for 4 seconds, in its own slot below the add toast. A warning present at mount never shows.
