---
'@tallyui/core': minor
'@tallyui/connector-medusa': minor
'@tallyui/connector-vendure': minor
---

`StoreOrderRefund` gains an optional `refundedAt`: when the store recorded the refund, as an ISO 8601 UTC instant (#1961).

| Connector | Source of `refundedAt` |
|---|---|
| Medusa | the refund's `created_at` |
| Vendure | the refund's `createdAt`. The order query now selects that field. |
| WooCommerce | not filled yet (#2352) |

An unreadable date leaves the field out and never makes the order unreadable.
