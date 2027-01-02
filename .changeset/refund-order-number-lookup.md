---
"@tallyui/pos": patch
---

A refunds report without a scope no longer stops or waits for good when the order numbers cannot be looked up.

`useStoreRefundsInRange` reads the refunded orders of such a report only to show their numbers. When the connector's `getOrders` threw at once or answered something other than a list, the read stopped with an error; when it never answered, the report kept its refund figure back for good. Now every refund is counted and only the order numbers are missing. The read waits up to 15 seconds for them, once: after that its later pages do not ask. A report with a scope (store, cashier, register or where the sale was made) needs the orders to know which refunds are its own, so it still waits for them and stops when they cannot be read.
