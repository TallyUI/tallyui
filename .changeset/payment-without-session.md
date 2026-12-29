---
"@tallyui/core": minor
"@tallyui/pos": minor
"@tallyui/components": minor
"@tallyui/connector-woocommerce": minor
---

A payment taken while the till knew no open register session no longer raises the expected cash of the session that completes its sale. This is for sales completed at a WooCommerce store on WCPOS 2.0.12 or 2.1.0-beta.1. The payment is also left out of the takings by method, and the store is told the same, so till and store agree. The sale stays in the sales total. The closing report names the payment with "Not counted in this session; In the sales total", so takings plus those lines equal the sales total.

Any other WCPOS version, Medusa and Vendure keep today's figures, and so does a sale completed before the update.

New: the `paymentWithoutSession` store capability, `noSession` on an `order.create` payment, `in_sales` on a closure's `taken_outside_session` rows, and `REOPEN_PAYMENT_NO_SESSION`, the sentence shown when a reopened sale with such a payment can't be paid back.

The order database moves to schema version 38 and does not go back: an older build does not show orders stored by this one.
