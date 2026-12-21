---
'@tallyui/pos': minor
'@tallyui/core': patch
'@tallyui/connector-woocommerce': patch
---

Order pay: `createOrderPayPush` puts a sale on the store as a pending order, takes it back when the cashier returns to the cart, and cancels it after a void. `orderPayCartLocked` and `orderPayTenderRefusal` tell a till when to lock the cart and when to refuse a tender. The outbox refuses an unpaid push form. No till uses the module yet.
