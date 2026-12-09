---
'@tallyui/components': patch
---

DiscountForm's dialog Coupon tab now follows v2's Add Discount sheet. It has a 128 px Coupon key column and a chevron on the picker. The dialog body fills its host's height, which puts a bordered footer at the bottom of a full-height sheet. The dialog's submit button now reads "Add Discount", and the tab, picker, footer and coupon-error labels come from the catalogue ("Discount value", "Discount kind", "Remove discount" and parseDiscount's errors stay literal, #2014). ToggleGroup's `attached` look changes to a `rounded-lg` card-filled group with `border-border` dividers and an accent hover on unselected items.
