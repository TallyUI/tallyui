---
"@tallyui/core": minor
"@tallyui/pos": minor
---

A connector must send `pageMethods` for every payment it refunds from the store's own payment page. For each refund key other than `cash` that the till cannot match exactly to a local page payment, it uses this field to put card refunds on the gateway's own Z line and cash refunds against drawer cash. Without the field, the till matches payments as before.
