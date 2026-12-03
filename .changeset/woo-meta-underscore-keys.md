---
'@tallyui/connector-woocommerce': patch
---

The WooCommerce connector now drops order custom fields whose key starts with `_`, so a WCPOS or WooCommerce internal key such as `_order_total` or `_woocommerce_pos_uuid` can never reach an order's meta.
