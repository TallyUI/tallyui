---
'@tallyui/connector-woocommerce': patch
---

On WooCommerce a variable product keeps its variations when the daily catalogue check corrects it, for example after a stock change the normal sync missed. Before, the corrected product arrived without variations and could not be sold until it was changed in the store. A till that already lost them gets them back at its next catalogue check.
