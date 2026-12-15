---
'@tallyui/connector-vendure': patch
---

Include till discounts in Vendure refund line amounts and return the order's rounding when refunding everything left on stores with non-ISO money precision.
`VendureOrder` surcharges now carry their `id`.
