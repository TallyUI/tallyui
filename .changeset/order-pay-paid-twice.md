---
'@tallyui/connector-woocommerce': minor
'@tallyui/pos': minor
'@tallyui/components': minor
---

A till payment for an order the customer has already paid on its pay page is no longer recorded or retried. The WooCommerce settle now answers `changed` with `paid: true` when payments the till did not take cover the order's total, or when the order carries a paid date and no longer waits for payment. The Orders list then tells the cashier that the customer has paid twice.

While a gateway payment on the order is still under way, the settle records nothing and answers `retry` with `payment_in_motion`. If the store's gateway attempts cannot be read, it refuses.

`checkTender` refuses the tender on a pushed sale while no order outbox carries the `orderPay` option. Pass that option to the outbox wherever a sale can be pushed.

The Orders list has its own sentences for `store_order_paid`, `store_order_changed`, `store_order_gone` and `store_refused`. Hosts that translate the catalogue have four new `orders.refusal_*` keys to add.
