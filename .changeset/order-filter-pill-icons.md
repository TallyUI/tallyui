---
'@tallyui/components': minor
---

`OrderFilterBar` takes a new `pillIcon` prop, `(pill: OrderFilterPill) => ReactElement | null`. The element it returns is drawn before that pill's label. A TallyUI icon takes the label's colour, primary when the pill is set; an icon from another set keeps its own colour. The icon is hidden from screen readers. Without `pillIcon`, the pills look as before. `OrderFilterPill` is a new exported type: `'status' | 'paymentMethod' | 'customer' | 'cashier' | 'store' | 'register' | 'date'`. This matches `ProductFilterBar`'s `chipIcon`.
