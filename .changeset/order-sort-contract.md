---
'@tallyui/core': minor
---

`ListOrdersQuery.sort` and `TallyConnector.orderSorts`: a closed set of server-side order sorts a connector declares per key and direction. A connector that declares none refuses a sort with `UnsupportedOrderSortError` (via `assertOrderFiltersSupported`'s new third argument) and keeps newest first.
