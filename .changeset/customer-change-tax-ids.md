---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/components': minor
'@tallyui/connector-woocommerce': minor
---

Changing the customer of a stored WooCommerce order now also puts the new customer's tax IDs on it. Before, the order and its receipt kept the previous customer's. Give the picked customer its `taxIds` in the order edit form's `renderPicker`, next to the addresses, and they go to the store in the same change. The customer row shows the tax IDs the order holds, and says so when some of them are not the new customer's, for example one that another plugin wrote. An empty `taxIds` list, or a change to no customer, removes the previous customer's tax IDs; a picked customer without `taxIds` leaves them and the row says so. The WooCommerce connector leaves `taxIds` out of a customer who has none, so pass `customer.taxIds ?? []`. New in core: `OrderEditSnapshot.taxIds`, `taxIds` on a customer change, and `sameOrderEditTaxIds`.
