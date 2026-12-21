---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
'@tallyui/pos': minor
'@tallyui/components': minor
---

A till payment for an order the customer has already paid on its pay page is no longer recorded or retried. The WooCommerce settle answers `changed` with `paid: true` when payments the till did not take cover the order's total. The Orders list then tells the cashier that the customer has paid twice. When such a covered order is cancelled, refunded, failed or in the trash, or carries a refund, the answer is a plain `changed`: the cashier checks the order.

`SettlePayRequest` gains `waitForGateway`, which the pushed-sale settler sets. While a gateway payment on the order is still under way, the settle then records nothing and answers `retry` with `payment_in_motion`. If the store's gateway attempts cannot be read, it refuses. A settle without it does not wait, as before. An order that other payments cover answers `changed` with or without it, where it could answer refused or `done` before.

`checkTender` refuses the tender on a pushed sale while no order outbox carries the `orderPay` option. Pass that option to the outbox wherever a sale can be pushed.

The Orders list has its own sentences for `store_order_paid`, `store_order_changed`, `store_order_gone` and `store_refused`. Hosts that translate the catalogue have four new `orders.refusal_*` keys to add.
