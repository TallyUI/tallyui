---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

Saving a customer's tax IDs on WooCommerce no longer deletes a VAT number that another plugin wrote over the till's own without a word. `getCustomer` and `updateCustomer` give a number that is stored but not in the store's list as `Customer.unlistedTaxIds`. An `updateCustomer` patch with `taxIds` is refused with the new `CustomerTaxIdsChangedError`, and nothing is saved, while such a number is stored and the patch does not name it in the new `seenTaxIds`. An app that edits a customer's tax IDs shows both lists and sends both back as `seenTaxIds`; the save is then also refused when any of them changed in between. A patch without `taxIds` is not checked and changes no tax ID. Not noticed: a number under a key that WCPOS itself does not read, or under a key with a leading underscore. A number written between the connector's read and its save is refused by the store with HTTP 409; one written inside the plugin's own save, between its revision check and its tax ID write, is still lost.
