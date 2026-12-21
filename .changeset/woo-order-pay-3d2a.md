---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

Order pay can push a sale as a pending, unpaid store order before the store's pay page opens (WOO-ORDER-PAY 3d2a).

`OrderPay` gains an optional `push(context, { pushId, recordId, envelope, local, adoptOnly })`, which answers `pushed`, `absent`, `refused` or `retry`. The WooCommerce connector implements it as `wooOrderPay.push`:

- It reads the store by the record uuid before it creates anything, so a lost create answer is read back and the order is adopted, never created twice.
- It creates only when the store's uuid resolver says no such record exists. The create carries no payment and no close.
- It adopts a found order only when that order is still `pending` or `pos-open` with nothing paid. Any other found order is refused as `store_order_changed`.
- `adoptOnly` reads and never creates.
- It refuses a malformed request before sending anything. That includes a `pushId` whose read mutation id would equal its own.

`SettlePayment` gains `methodId`. The refused-order settle records a leg under the till's own method id when the store lists that method, and as `pos_cash` or `pos_card` otherwise. When the store's method list cannot be read, it retries before recording anything.
