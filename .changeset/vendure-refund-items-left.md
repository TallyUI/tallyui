---
'@tallyui/connector-vendure': minor
'@tallyui/core': minor
---

On a Vendure store that counts what is left to refund, the till uses the store's own count. An item refunded in the dashboard over two payments, or returned to stock there, no longer blocks the others, and after a cancelled item each item keeps its own part of the discount. Apps pass `refundItemsLeft: true` to `getVendureOrder` and price a discounted line with `vendureDiscountedLineTotal`.
