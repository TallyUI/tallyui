---
'@tallyui/components': minor
'@tallyui/connector-medusa': minor
'@tallyui/connector-vendure': minor
'@tallyui/core': minor
'@tallyui/pos': minor
---

The till can now learn what became of a card payment the store had not confirmed (#1810). It asks a store that advertises `payment.outcomes`, when `useOrderOutbox` is given `paymentOutcomes`; call `askPaymentOutcomes()` when the till comes back online. A payment that is decided after its session closed is listed on the register's next Z, under "Card payments decided after their session closed", with its own totals. The closed Z does not change, and the new Z's own sales, takings and tax do not include it. The orders list and the closure sheet show the latest answer, and a card payment to check that came from an earlier session now names that session.

Register contract 8 sends the store which sales and card payments a closure left out (`leftOut`) and which earlier ones were decided since (`latePayments`). Orders move to schema version 35. That step is one-way: an older version of the app does not see orders stored by this one.

A Z template of your own has to print `late_card_payments` to show the list on paper.
