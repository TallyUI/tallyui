---
'@tallyui/components': minor
'@tallyui/pos': minor
---

The cart gains WCPOS v2's Subtotal column (Cart Settings › Columns), off by default and placed between Regular Price and Total. It shows quantity × unit price before discounts and coupons: CartLine takes it as `lineSubtotal`, and the Cart passes each line's display amount. Fee and shipping rows leave the cell empty. pos's `cart.columns` setting and `CART_COLUMN_IDS` gain `subtotal`. v2's Tax switch on Subtotal and Total is not included.
