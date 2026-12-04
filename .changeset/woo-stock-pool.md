---
'@tallyui/connector-woocommerce': minor
---
A variation whose `manage_stock` is `"parent"` (it sells from its parent's stock) now reports the parent's stock with `poolId` set to the parent's id while the parent manages stock, so the till's stock guard counts every such variation against the one parent quantity.
