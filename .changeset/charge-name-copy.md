---
"@tallyui/components": patch
---

`ChargeForm`'s name field is labelled as in WCPOS v2 for the kind being entered, "Fee Name", "Shipping Method Title" or "Name" (new catalogue keys `pos_cart.fee_name` and `pos_cart.shipping_method_title`), and its placeholder shows the default a blank name takes (Fee, Shipping or Product). With `layout="dialog"` the form no longer names itself as a group, so the host dialog's title is its only name.
