---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A cashier can now change the tax of a custom item already in the cart, and mark it virtual or downloadable, in the line's Edit form. The tax can only be read there when `canEditTax` is off, as in Add charge. Product lines are unchanged. On a WooCommerce sale resumed with a store payment on it, shipping that takes its tax class from the items now follows a change of that class when an item is added, removed or edited; before, it kept the old rate, so the total can differ from the one shown before this version.
