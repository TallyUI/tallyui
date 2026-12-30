# order.create version 17: the session that took a payment

Status: built in `@tallyui/core` (server checks) and sent by `@tallyui/pos` when a payment was taken in another register session than the order's.

## Why

A sale can take 6.00 in cash, be parked over a register close, and be finished in the next session. The order carries one session, so a store that puts every payment in the order's session counts those 6.00 in the wrong drawer (ADR-107).

## The version

- **order.create 17 is 16 plus an optional `payments[].sessionId`:** the register session that took this payment. It is the till's own session id, 1 to 36 characters.
- A new payment without the field was taken in the session of the command that brings it (`sessionId`, which carries a late sale's session too). A command at version 1 or 2 names none; "What the store does" says where its payments count. A payment the store already has keeps the session the store recorded for it.
- At any version, the shape check refuses a `sessionId` that is not a string of 1 to 36 characters. Below 17, the version gate refuses a valid one with `invalid_payload` (`payments[i].sessionId requires version 17`).
- A server never insists on the field: a version 17 command without any payment session is valid.
- 17 includes 16's fractional quantities. A store that takes 17 but does not sell part quantities leaves `decimalQuantity` out, and the till sends it none.
- `order.update` wraps the same payload. It carries the field at `createVersion` 17.

## The till

The till sends 17 only when a payment's session differs from the order's, puts the field only on those payments, and sends it only to a store that declares order.create 17. Every other sale keeps its version and its bytes. A sale that was already sent keeps the version it was sent at. An order that can't go above version 4's rules (a coupon without line shares, a custom-line fact the store does not take, or a sale saved without the figures version 3 needs) goes as before, without its payments' sessions. A payment that an earlier closure already named in `heldPayments` then counts again in the closure that lists the order, and the store's figure for that later closure is over by it.

## What the store does

- **A closed session.** Expected = the float, the closure's movements, the payments of the orders in the closure's `orderIds` whose own session is this one or that name no session, and the closure's `heldPayments`, each `clientPaymentId` once. The store checks each held `clientPaymentId` when the closure arrives. The closure's amount stands when the store has nothing recorded for that payment yet, or when the recorded method is the same and the recorded total is not larger: a parked 20.00 finished later at 15.00 with change keeps 20.00, because the drawer was counted against it. Otherwise the recorded payment counts, with its own method and amount, so a closure can't hide a shortage by naming less. Recorded means on any order the store holds, also one this closure does not list; a refused order or a draft does not count. Refunds come off it: the ones the closure's `refundIds` names, at the store's own amounts and methods (ADR-080 amendment 8), or this session's own when the closure has no `refundIds`.
- An order that is not in the closure's `orderIds` adds nothing to that closure. So a late sale stays out of it, as it stays out of the till's Z. `orderIds` lists `clientOrderId`s. For a payment an `order.update` brought, the one that counts is the update's own, not the one the store order was created with.
- **An open session.** Expected so far counts the payments whose own session is this one, on the orders the store has. Money on a parked sale is not known to the store until the closure names it.
- **A payment's own session** is its `sessionId`, else the session of the command that brought it. On an `order.update`, a payment the store already has (it comes with its `paymentId`) keeps the session the store recorded for it, and the till sends no `sessionId` on it.
- **A payment marked `noSession`.** It never counts in the expected cash of a session, also not when a closure's `orderIds` lists its order. The order's other payments follow the rules here. See `payment-without-session.md`.
- **A payment that names no session.** A command at version 1 or 2 names none, and cash taken on the store's pay page comes with no command. Such a payment counts in the closure whose `orderIds` lists the command's `clientOrderId`, or that of the order the page was opened for. Until that closure arrives, the open session's figure misses it. Other money on the order that no till took, such as a card payment on the pay page or a payment made in the web shop, was never in a till's drawer and counts in no closure.
- A payment that names a session already closed changes neither that closure nor the open one.
- A held payment that no order ever names (discarded, given back later, or on a refused sale nobody reopens) stays in the closure that took it. When such a payment is cancelled in a later session, the till records a `paid_out` there (#3253). Discarding the sale records none (#3273).

| Store | Till | Result |
|---|---|---|
| older | new | Neither field is sent. Same bytes as today, same false variance as today. |
| claims 17 only | new | Closure 2 right, closure 1 still short. |
| claims 7 only | new | Closure 1 right, closure 2 still over. |
| claims both | new | Both right. |
| claims both | older | Neither field arrives. Today's rule. |

So a host claims order.create 17 and register 7 together, in one release of its store side.

One case is left. The till takes a payment out of its own figure when the store answers that its capture failed or is uncertain, and all of a sale's payments when the sale is cancelled on the store. The rule above still counts them, so the store's figure is over by them (#3265).

## Payment ids

Every payment taken at the till, on a reader too, has one `clientPaymentId` from the moment it is added to the sale. It is a UUIDv7, and it stays the same when the sale is parked, finished, or reopened after the store refused it. So a replacement order can bring a `clientPaymentId` the store has seen on the refused order, and the store must accept it. This holds for every store, also one that takes neither order.create 17 nor register 7. A payment that is removed and added again has a new id. A cash or external payment on a sale saved by an older till gets its UUIDv7 when the sale is finished.
