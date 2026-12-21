---
'@tallyui/components': patch
---

A screen reader now reads the amount on a cart row's Total button ("Bag, €0.10, actions" instead of "Edit total of Bag"). With the Total column hidden the button wraps another cell, and its name is "Bag, actions". If you build your own cart, pass the formatted total shown in the row to the new `amount` prop on `CartLineStrip`.

The catalogue keys `pos_cart.total_actions_amount` and `pos_cart.total_actions` replace `pos_cart.edit_total_of`. Update your own translations and any tests that find the button by its old name.
