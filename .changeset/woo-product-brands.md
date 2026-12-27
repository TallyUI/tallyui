---
'@tallyui/connector-woocommerce': minor
---

WooCommerce products keep their brands, sales count, creation date and menu order. `getBrands` answers a product's brands, so an app can fill the Brands pill and the Brands card in Reports. A variable product's choices now stand in the order the merchant set in WooCommerce, with ties by id; before, they stood in id order. The product schema goes to version 7: a till drops its stored products once and pulls them again. The sales count is the one the product had when the till last pulled it.
