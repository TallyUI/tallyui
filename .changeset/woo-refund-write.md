---
'@tallyui/connector-woocommerce': minor
---

Add a WooCommerce refund builder and transport that require WCPOS Pro. The transport reads the store before resending a refund and recognises its own refund by its key. When a payment provider could have paid a refund the store does not show, the refund stays unknown and is never sent again.
