---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/components': minor
'@tallyui/connector-woocommerce': minor
---

The WooCommerce connector reads a customer's tax ids, so the sale and the till's receipt show them. The store still puts the customer's own tax ids on the order, with their label and verification, unless the cashier changes them on the sale; ids removed on a sale now stay off the order. A store that copies them says so with the new capability `customerTaxIdsCopied`. **This stores orders at schema version 36: after going back to an older version of the app, orders stored by this one are not shown until you upgrade again.** The orders list now also says it when a sale with a part quantity and a coupon known only by its code went without its tax ids, custom fields, edited SKUs or virtual and downloadable marks; orders from before this version can show that notice too, and it is true for them. An app that shows its own notice for `extrasNotSent` should also show the new `taxIdsRemoval`. An app that parks carts itself must keep the customer's `taxIds` and `taxIdSource`, or ids the cashier removed come back on the order. `setCustomer` needs the customer's `taxIds` as read; without them the sale shows none and the cashier cannot remove them.
