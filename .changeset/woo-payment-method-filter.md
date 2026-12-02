---
"@tallyui/connector-woocommerce": minor
---

`listOrders` now sends `paymentMethod` to WCPOS `wcpos/v2/orders` as `payment_method`, matching the order's gateway or any split tender's gateway. Both `orderFilters` and `WOO_ORDER_FILTERS` now list `paymentMethod`. An empty `paymentMethod` resolves no orders without a request. `registerId` is still refused.
