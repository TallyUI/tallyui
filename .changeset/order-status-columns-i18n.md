---
"@tallyui/components": patch
---

`OrderStatusBadge` and `useStoreOrderColumns` read their words from the catalogue:
- the status labels, such as Completed and On hold (`order_status.*`; Medusa's `canceled` shares `order_status.cancelled`, and an unknown status still shows its raw word);
- the column headers, the "Filter orders by {name}" button names and the `ID: {id}` customer fallback (`store_order_columns.*`), with Date Created, Total and Guest reusing `common.*`.

The English is unchanged.
