---
'@tallyui/components': minor
---

`DiscountForm` takes `autoFocus`: the amount field takes focus when the form mounts, and again when the Quick discount tab is shown, as v2's Alt+D does. Off by default, so a tablet's keyboard stays down when the form is opened by touch. `Cart` now passes it only when the `cart.discount` shortcut (Alt+D) opens the order discount form; its Discount buttons open the form without focusing it.
