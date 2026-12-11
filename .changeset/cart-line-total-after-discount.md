---
'@tallyui/components': minor
'@tallyui/pos': minor
---

The cart line Total now shows what the line costs after its own discounts, its share of the order discounts and its coupons, as WCPOS v2 does. The Subtotal column still shows the figure before discounts. pos adds `displayLineTotalMinor(order, lineId)`, a pure function that gives that figure in the store's display mode. On WooCommerce it returns Woo's own line figure, so the display's rounding cent stays in Subtotal. It is not stored, and order.create is unchanged.

A column missing from a saved cart column order now goes just before its default neighbour, or at the end if that neighbour is also missing. So a store whose order was saved before the Subtotal column existed sees Subtotal before Total.
