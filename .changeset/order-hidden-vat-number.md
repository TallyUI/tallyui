---
'@tallyui/connector-woocommerce': patch
---

Changing the customer of a stored WooCommerce order no longer deletes a VAT number that another plugin wrote over the till's own without a word. The store lists only its own number in that case. The connector now also gives the stored one in `OrderEditSnapshot.taxIds`, so the order edit form shows it, and a change made before it was seen comes back as a conflict. A number written in the moment between the connector's read and its write is still lost.
