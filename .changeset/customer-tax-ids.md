---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/components': minor
'@tallyui/connector-woocommerce': minor
---

The WooCommerce connector reads a customer's tax ids, so the sale and the till's receipt show them. The store still puts the customer's own tax ids on the order, with their label and verification, unless the cashier changes them on the sale; ids removed on a sale now stay off the order. A store that copies them says so with the new capability `customerTaxIdsCopied`. **This stores orders at schema version 36: after going back to an older version of the app, orders stored by this one are not shown until you upgrade again.** An app that shows its own notice for `extrasNotSent` should also show the new `taxIdsRemoval`.
