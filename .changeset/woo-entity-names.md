---
'@tallyui/connector-woocommerce': patch
---

Category and tag names from WooCommerce are now shown with their HTML entities decoded. WordPress returns term names escaped, so the till showed `Fish &amp; Chips` in category columns, the product edit sheet and Tag pills; it now shows `Fish & Chips`. The decode happens when the traits read a name, so stored documents and category ids are unchanged.
