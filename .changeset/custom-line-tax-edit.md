---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A cashier can now change the tax of a custom item already in the cart, and mark it virtual or downloadable, in the line's Edit form. The tax can only be read there when `canEditTax` is off, as in Add charge. Product lines are unchanged. On a WooCommerce sale that holds its saved tax rates (one resumed with a payment on it, or one the store refused and the till reopened), shipping that takes its tax class from the items now follows a change of that class when an item is added, removed or edited; before, it kept the old rate, so the total can differ from the one shown before this version, and so can the amount given back when an item the store no longer sells is taken off a reopened sale.
