---
"@tallyui/core": minor
"@tallyui/pos": minor
---

A connector must send `pageMethods` for every payment it refunds from the store's own payment page. For each refund key other than `cash` that the till cannot match exactly to a local page payment, it uses this field to put card refunds on the gateway's own Z line and cash refunds against drawer cash. Without the field, the till matches payments as before.

The Z report also corrects the tax of a refund that is part page payment and part the store's own payment, whether or not the store sends the field: it counts only the tax on the part the till counts, where it counted the whole refund's tax.
