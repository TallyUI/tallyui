---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/connector-vendure': minor
'@tallyui/components': patch
---

Vendure refunds work when the store keeps money more precisely or less precisely than the currency (JPY or KWD at the default precision 2, #2331).

- `vendureRefundToStore` builds the store-unit refund payload once, when the refund is built. It reprices lines from a fresh order read with the store's own rule, scales other amounts exactly or refuses them, and refuses a till total outside a derived rounding bound. `vendureRefundResultToIso` converts the store's answer back to ISO minor units; `VendureRefundPrecisionError` names the refused field.
- `submitOrderRefund` takes an optional `wire` (core type `OrderRefundWire`). It is stored once with the command and sent as the payload on every send of that command id, resends included. The stored envelope stays in ISO minor units for every reader. With no `wire` nothing changes.
- `RefundForm` caps the refund that empties the order at the remaining total when rounded line figures exceed it by at most one minor unit per line.
