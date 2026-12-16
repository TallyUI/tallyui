---
'@tallyui/connector-vendure': minor
---

`vendureOrderToIso(order, moneyPrecision)` converts an Admin API order's money from the store's units to ISO minor units, with the same rounding as `toVendureStoreOrder`, so a screen that reads the raw order shows the receipt's figures.
