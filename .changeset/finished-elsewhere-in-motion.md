---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A reopened sale that was already finished as another order no longer says "Finish or void the payment in progress" while a payment is running on it: finishing it would charge the customer twice. With `orders`, `complete()`, `resume` and `switchSale` now say "This sale was already finished as another order, so don't finish the payment in progress: the customer would pay twice. Void it, then park this sale and resume it to clear it." A card reader payment that is already authorized cannot be voided at the till, so the message says to park the sale and ask a manager.

The message is exported as `SALE_FINISHED_ELSEWHERE_IN_MOTION`, with the catalogue key `pos_sale.finished_elsewhere_in_motion`.
