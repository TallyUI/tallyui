---
"@tallyui/core": minor
"@tallyui/pos": minor
"@tallyui/components": minor
"@tallyui/connector-woocommerce": minor
---

The till can leave a payment that was taken while it knew no open register session out of the expected cash and the takings of the session that completes its sale. It does so only at a store that declares `paymentWithoutSession`, and no connector declares it yet, so expected cash and takings stay as they were. At such a store the sale stays in the sales total, and the closing report names the payment with "Not counted in this session; In the sales total", so takings plus those lines equal the sales total.

WooCommerce does not declare it, because WCPOS 2.0.12 would then leave the payment out of its sales total and its running total too. Its expected cash stays too high by such a payment, and the closing report goes on naming it (#3554).

Fixed at every store: a card taken without a session, on a refused sale that was reopened and completed again after its closing report, is now taken off that report's sales in the next report when the store refuses the card. Before, no report was corrected, so the sales stayed too high.

New: the `paymentWithoutSession` store capability, `noSession` on an `order.create` payment, `in_sales` on a closure's `taken_outside_session` rows, and `REOPEN_PAYMENT_NO_SESSION`, the sentence shown when a reopened sale with such a payment can't be paid back.

The order database moves to schema version 38 and does not go back: an older build does not show orders stored by this one.
