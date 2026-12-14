---
'@tallyui/connector-vendure': patch
---

createVendureOrderTransport also sends order.update (a reopened sale's new state) in the store's money units, and refuses one the store cannot hold exactly.
