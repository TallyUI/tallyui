---
"@tallyui/connector-vendure": patch
---

`vendureRefundable` now counts the units of a Failed refund marked by the vendurepos plugin (`metadata.tallyFailedObservedAt`) as refunded, but does not subtract its shipping or money. The refund form no longer offers those units again (vendurepos/app#614).
