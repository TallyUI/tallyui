---
'@tallyui/connector-woocommerce': minor
---
A variation that does not manage its own stock while its parent does now reports the parent's stock with `poolId` set to the parent's id. As in WCPOS v2, the till's stock guard counts every variation drawing from that parent against the same parent quantity.
