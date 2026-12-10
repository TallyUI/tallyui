---
'@tallyui/components': minor
---

`OrderFilterBar` takes a new `pillIcon` prop, `(pill: OrderFilterPill) => ReactElement | null`. The element it returns is drawn before that pill's label and coloured like the label: primary when the pill is set. The icon is hidden from screen readers. Without `pillIcon`, the pills look as before. `OrderFilterPill` is a new exported type: `'status' | 'paymentMethod' | 'customer' | 'cashier' | 'store' | 'register' | 'date'`. This matches `ProductFilterBar`'s `chipIcon`.
