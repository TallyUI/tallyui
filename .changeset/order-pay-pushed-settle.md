---
'@tallyui/pos': minor
'@tallyui/core': minor
---

Settle a sale the till already pushed onto its own store order. `createPushedSettler` gives the order outbox an `orderPay` route: a pushed sale is never sent as a new order, and its payments go onto the order the store already holds. While the till cannot read its order-pay links, the outbox holds every send and shows a sync problem. `createOrderPayPush` now requires that route as `outboxRoute`, and refuses to push until an outbox carries it. `createOrderPayStore` takes a function that opens the collection, and opens it again after a failure. A settle answered `changed` may carry `paid: true` when the store order was paid with other money.
