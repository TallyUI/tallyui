---
"@tallyui/core": minor
"@tallyui/pos": minor
"@tallyui/components": minor
"@tallyui/connector-vendure": patch
---

The store can now tell which register session took each payment. Until now it put all of an order's money in the order's own session. With 6.00 taken in one session, the sale parked, and 4.00 taken in the next, the store was 6.00 short on the first closure and 6.00 over on the second, while both drawers were right.

- `order.create` 17 carries an optional `payments[].sessionId`, only on a payment that was taken in another session than the order's.
- Register contract 7 carries an optional `heldPayments` on the closure: the money it counted that is on no order the store holds. That is money on a parked sale or the live cart, on a discarded parked sale, and on a sale the store refused that has not been finished again.
- Register contract 7 also carries an optional `refundIds`: the refunds the closure counted. A refund made in one session and paid out in a later one was counted by the till in the session that paid it, and by the store in the other. A store that claims contract 7 takes off the refunds the closure names.
- `useRegisterSession` has the new action `closureApprovalInput(counted)`, which returns the variance and both lists together for an approval request. `closeSession` takes the approved lists back as `approvedRefundIds` and `approvedHeldPayments` and refuses the close when one has changed.
- A cash or external payment has one id from the moment it is added. It keeps it when the sale is parked, finished, or reopened after the store refused it. This includes a reader payment that a driver in the app charges: its `collect` now gets a UUIDv7 as `legId`, 36 characters, where it got a shorter id before. Check that your provider takes a reference of that length.

A store should claim `order.create` 17 and register 7 together. With only one of them, one of the two closures is still wrong. A store that claims neither gets the same commands as before, but it must accept a payment id it has seen on a refused order when the replacement order brings it.

The till's order store moves to schema version 33. The migration changes nothing in a row, but it is one-way: an older app version doesn't see the orders stored after it.
