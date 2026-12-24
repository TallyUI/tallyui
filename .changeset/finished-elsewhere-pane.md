---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The tender pane now tells the cashier when a reopened sale was already finished as another order, before anything is pressed. Until now the till only said so on Complete sale, after the customer could have paid a second time. With no payment taken, the pane says "This sale was already finished as another order, so take no payment here. Park this sale and resume it to clear it." While the card reader is collecting, it says to cancel the payment first. With a payment already taken, it says to give it back or to ask a manager, as Complete sale does. The pane does not block taking a payment.

`useSale` returns the sentence as `finishedElsewhere`, or `null`; it needs `orders`. The new message is exported as `SALE_FINISHED_ELSEWHERE_OPEN`, with the catalogue key `pos_sale.finished_elsewhere_open`. The reader's text has the key `tender.finished_elsewhere_cancel`.

A payment still in progress on the reopened sale that the other order already holds no longer makes the till say "Void it": that payment is part of the order that finished the sale. Resuming such a parked copy now clears it, also when the other order holds every payment taken on the copy. Until now only a copy with no payment of its own was cleared.

Back on the tender pane no longer offers to void a payment that the other order holds too. `useSale` lists those payments as `heldElsewhere`, and the cancel view leaves them out; when nothing else is left to void, Back goes to the cart, so the sale can be parked and resumed as the sentence says. Until now the cashier could void a payment that is part of the finished order. New sale, closing the sale and switching to another sale say the same sentence, instead of asking to take the rest of the payment.

While another order has finished the sale, the till no longer shows a pay-back, refund due or discard button on the copy, in the tender pane, its ledger and the cart, and no "refund the customer" text. That order has already settled the payments it holds. The change of cash taken on the copy that the other order does not hold still shows: nobody has handed that over. `discardPayBack()` returns `null`, closing the sale no longer asks for the discard, and the cart shows the sentence under its totals.
