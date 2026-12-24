---
"@tallyui/pos": minor
"@tallyui/components": minor
---

A payment amount that was filled in but never completed is no longer saved as money taken. `setTender()` and `startTender('external')` fill in an amount before anybody has paid. After a restart, or when the sale was parked and opened again, the sale came back with that amount as paid, and `complete()` finished it without any payment and without a message.

Such a sale now comes back unpaid, with a sentence that asks the cashier to check whether the payment was taken. Completing and changing it are refused until the cashier answers. `Cart` shows the sentence with "It was taken" and "It was not taken". An app with its own cart must show `sale.enteredPayment.sentence` and call `sale.settleEnteredPayment(taken)`.

Discarding such a parked sale now needs a manager: `discard` and `deleteParkedOrder` refuse it with `PARKED_PAYMENT_ENTERED`, and `discardWithApproval` keeps it in `order_drafts` as a record. An app that sends `PARKED_DISCARD_NEEDS_APPROVAL` to its approval step must send `PARKED_PAYMENT_ENTERED` there too.

The Z now names every parked sale a manager discarded in its session. One that an order of the same session had already finished was missing from `discarded_parked_sales`. No figure on the Z changes.

The parked list no longer shows such an amount as paid. A sale parked by an older version still opens with it as paid.

`Cart` no longer draws its Cash, Card terminal and Checkout buttons while it is the phone's Pick items list. The tender pane around the list takes the payment. Card terminal there filled in the whole amount as a payment.
