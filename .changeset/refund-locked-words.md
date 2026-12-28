---
'@tallyui/connector-woocommerce': minor
'@tallyui/pos': minor
'@tallyui/components': minor
---

A refund that waits for the store's answer can now say why none comes. When the plugin that owns the WooCommerce refund route is off or gone, reading the refund gives the reason `refund_route_missing` instead of `refunds_read`. The new `refundRouteMissing(outcome)` recognises that case, and the new `storeCannotAnswer` prop of `RefundNeedsAdminNotice` adds a line with the cause and what to do. The refund stays held as before.
