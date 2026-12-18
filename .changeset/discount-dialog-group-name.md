---
"@tallyui/components": patch
---

With `layout="dialog"`, `DiscountForm` no longer names itself as a group on either the Quick discount or the Coupon tab, so the host dialog's title is its only name, as `ChargeForm`'s dialog body already does. The inline layout keeps its group named by `title` (default "Discount"). Both layouts' root now carries `testID="discount-form"`.
