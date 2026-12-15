---
'@tallyui/pos': minor
---

`useSale` and `finalizeOrder` take an optional `cashierCheckId`; `pos_orders` goes to schema version 31 (identity migration) and stores it, and the till sends it at order.create 15 (`ORDER_CREATE_MAX_VERSION` is 15) when the store takes 15. Below 15 the id is dropped.
