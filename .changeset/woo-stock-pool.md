---
'@tallyui/connector-woocommerce': minor
---
A variation whose `manage_stock` is `"parent"` (it sells from its parent's stock) now reports the parent's stock with `poolId` set to the parent's id while the parent manages stock, so the till's stock guard can count such variations against the one parent quantity. The product schema moves to version 6 so a variation's `manage_stock` may be stored as `"parent"`; a till resyncs its products once.
