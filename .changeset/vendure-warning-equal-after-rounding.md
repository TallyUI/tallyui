---
'@tallyui/connector-vendure': patch
---

On a store that keeps more decimals than the currency, createVendureOrderTransport drops a mismatch warning whose till and store figures round to the same amount, instead of reporting a difference of nothing.
