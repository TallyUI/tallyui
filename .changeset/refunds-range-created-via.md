---
'@tallyui/pos': minor
---

`useStoreRefundsInRange` can count only the refunds of orders made in one place: its `scope` takes `createdVia`, next to `storeId`, `cashierId` and `registerId`. With `createdVia: 'woocommerce-pos'`, a report of a WooCommerce shop's till sales leaves out refunds of online orders. A refund whose order does not say where it was made is in `unscoped`. Without `createdVia` in the `scope`, nothing changes.
