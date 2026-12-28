---
'@tallyui/connector-woocommerce': patch
---

A sale with a total of 0 and no payment now reaches the WooCommerce store. Before, the connector refused it for good after the till had completed it.
