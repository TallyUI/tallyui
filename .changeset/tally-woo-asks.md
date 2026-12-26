---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
'@tallyui/components': minor
---

The store settings carry the store's own time zone in `timezone`, so an app can print and report in the store's time instead of the device's. The WooCommerce connector fills it from the store, or from the WordPress site when the store has none, and leaves it out when neither gives a zone the device can use. The connector also exports `readWooSiteInfo`, which reads the WordPress, WooCommerce and WCPOS versions a store runs, for a "Copy debug info" text. `@tallyui/components` now exports `addressLines`, which lays out an address the way its country writes it.
