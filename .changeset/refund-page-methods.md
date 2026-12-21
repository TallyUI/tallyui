---
"@tallyui/core": minor
"@tallyui/pos": minor
---

A connector must send `pageMethods` for every payment it refunds from the store's own payment page. When the till has no local page payment for the order, it uses this field to put card refunds on the gateway's own Z line and cash refunds against drawer cash. Without the field, nothing changes.
