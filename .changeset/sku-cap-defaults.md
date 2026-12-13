---
'@tallyui/core': minor
'@tallyui/components': minor
---

Cart and ChargeForm now cap SKUs and names at the order.create bounds by default, so a host that passes no caps can no longer let a cashier type a value the store will refuse or cut. A custom line's SKU is capped at 64 characters, a catalogue line's at 100, and any new or changed name at 255 (a longer name kept by the store still saves unchanged). A `skuMaxLength` the host passes still wins. Core exports the two new bounds as `ORDER_CUSTOM_LINE_SKU_MAX` and `ORDER_NAME_MAX`, next to `ORDER_LINE_SKU_MAX`.
