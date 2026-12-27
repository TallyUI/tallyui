---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/connector-woocommerce': minor
---

Products can be sorted by sales, creation date, last change and menu order. A catalogue's `sort.field` may now be `sales`, `created`, `modified` or `menuOrder`. They read four new optional product traits: `getSalesCount`, `getCreatedAt`, `getModifiedAt` and `getMenuOrder`. The WooCommerce connector has all four; with traits that lack one, the products keep the order they came in. `PRODUCT_SORT_FIELDS` still lists the six default columns only.
