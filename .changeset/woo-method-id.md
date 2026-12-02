---
'@tallyui/connector-woocommerce': minor
---

A stock WCPOS 2.0.7+ store with exclusive prices now takes order.create 10. The ledger records a payment's own method id when the store lists it as recordable, otherwise using `pos_cash` or `pos_card` as before.
