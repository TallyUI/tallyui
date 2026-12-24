# order.create version 17: the session that took a payment

Status: built in `@tallyui/core` (server checks) and sent by `@tallyui/pos` when a payment was taken in another register session than the order's.

## Why

A sale can take 6.00 in cash, be parked over a register close, and be finished in the next session. The order carries one session, so a store that puts every payment in the order's session counts those 6.00 in the wrong drawer (ADR-107).

## The version

- **order.create 17 is 16 plus an optional `payments[].sessionId`:** the register session that took this payment. It is the till's own session id, 1 to 36 characters.
- A new payment without the field was taken in the session of the command that brings it (`sessionId`, else `lateSessionId`). A payment the store already has keeps the session the store recorded for it.
- At any version, the shape check refuses a `sessionId` that is not a string of 1 to 36 characters. Below 17, the version gate refuses a valid one with `invalid_payload` (`payments[i].sessionId requires version 17`).
- A server never insists on the field: a version 17 command without any payment session is valid.
- 17 includes 16's fractional quantities. A store that takes 17 but does not sell part quantities leaves `decimalQuantity` out, and the till sends it none.
- `order.update` wraps the same payload. It carries the field at `createVersion` 17.

## The till

The till sends 17 only when a payment's session differs from the order's, puts the field only on those payments, and sends it only to a store that declares order.create 17. Every other sale keeps its version and its bytes. A sale that was already sent keeps the version it was sent at. An order that can't go above version 4's rules (a coupon without line shares, or a custom-line fact the store does not take) goes as before, without its payments' sessions.

## What the store does

- **A closed session.** Expected = the float, the closure's movements and refunds as before, the payments of the orders in the closure's `orderIds` whose own session is this one, and the closure's `heldPayments`, each `clientPaymentId` once. For an id in both, the closure's amount stands, because the drawer was counted against it.
- An order that is not in the closure's `orderIds` adds nothing to that closure. So a late sale stays out of it, as it stays out of the till's Z.
- **An open session.** Expected so far counts the payments whose own session is this one, on the orders the store has. Money on a parked sale is not known to the store until the closure names it.
- **A payment's own session** is its `sessionId`, else the session of the command that brought it. On an `order.update`, a payment the store already has (it comes with its `paymentId`) keeps the session the store recorded for it, and the till sends no `sessionId` on it.
- A payment that names a session already closed changes neither that closure nor the open one.
- A held payment that no order ever names (discarded, given back later, or on a refused sale nobody reopens) stays in the closure that took it. If the cash is given back in a later session, that is the `paid_out` there (#3253).

| Store | Till | Result |
|---|---|---|
| older | new | Neither field is sent. Same bytes as today, same false variance as today. |
| claims 17 only | new | Closure 2 right, closure 1 still short. |
| claims 7 only | new | Closure 1 right, closure 2 still over. |
| claims both | new | Both right. |
| claims both | older | Neither field arrives. Today's rule. |

So a host claims order.create 17 and register 7 together, in one release of its store side.

## Payment ids

A cash or external payment has one `clientPaymentId` from the moment it is added to the sale. It is a UUIDv7, and it stays the same when the sale is parked, finished, or reopened after the store refused it. So a replacement order can bring a `clientPaymentId` the store has seen on the refused order, and the store must accept it. This holds for every store, also one that takes neither order.create 17 nor register 7. A payment that is removed and added again has a new id.
