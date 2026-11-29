---
'@tallyui/components': minor
'@tallyui/pos': minor
---

Components: opt in to inline regular price, sale price and stock editing in the Products table by passing `edit` to `productsScreenColumns`. The editor surface is opt-in: without `edit`, the table and its columns are unchanged.

POS: use `useProductEdit` to read a store snapshot on focus and commit a cashier’s change against it.
