---
'@tallyui/components': minor
---

`CheckoutTitle` takes an optional `saving` prop, as WCPOS v2's checkout column. When it is true and the order has no store display ID yet, a line skeleton (`{testID}-skeleton`) stands in for the heading. `Cart` passes `useSale().saving`, so with `checkoutTitle` on, the heading gives way to the skeleton while the sale saves.
