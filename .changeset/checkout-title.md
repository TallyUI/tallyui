---
'@tallyui/components': minor
---

New `CheckoutTitle`, WCPOS v2's checkout title: the order reference, the customer (or Guest), the day and the time, as one heading. `Cart` draws it above the lines during the tender stage when given `checkoutTitle` (default `false`, so nothing changes until an app opts in). A phone checkout header can render `CheckoutTitle` on its own. There is no loading skeleton, since the sale is in memory.
