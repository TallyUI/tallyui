---
'@tallyui/components': minor
---

`DiscountForm` takes `autoFocus`: the amount field takes focus when the form mounts, and again when the Quick discount tab is shown, so a keyboard shortcut (v2's Alt+D) lands the cashier in the amount. Off by default. Hosts can drop their DOM lookup of `discount-amount-input`.
