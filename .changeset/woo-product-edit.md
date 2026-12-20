---
'@tallyui/connector-woocommerce': minor
---

The WooCommerce connector now implements `productEdit` for the regular and sale price of a simple product or a variation, on stores with WCPOS 2.0.4 or later. Each call writes one price, compare-and-set on the store's own revision. An edit that would leave the sale price at or above the regular price is refused with "The sale price must be lower than the regular price." and writes nothing. If the store changes the sale price while saving a regular price, the edit throws `ProductEditPricesChangedError`, whose message the till shows, instead of reporting it as saved. A scheduled sale price is not offered for editing.
