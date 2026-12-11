---
'@tallyui/core': minor
'@tallyui/pos': patch
---

`StoreOrder.customer` gains optional `phone` and `taxIds` (`CustomerTaxId[]`), so a connector can carry the customer's phone and tax IDs as the store records them on the order. Each is absent when the store records none or the connector does not read it; `taxIds` is never an empty array. A store-order reprint already printed `taxIds` on the plain receipt; the WCPOS receipt source for a store order (`wcposSourceFromStoreOrder`) now carries them too, as the till's own sources do. The phone is not printed.
