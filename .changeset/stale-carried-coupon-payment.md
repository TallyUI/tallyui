---
"@tallyui/components": patch
"@tallyui/pos": patch
---

A sale whose carried coupon no longer applies takes no payment, and a card payment already in progress on it can be reached.

A sale reopened after the store refused its coupon carries the coupon's amount. When its lines or customer change, that amount no longer applies. `startTender` already refused such a sale, but a change made on the payment screen still let a payment in, on a sale that then could not complete. Now `addTender` and `setTender` refuse it with the same sentence, and the payment screen shows that sentence as soon as the change is made. Undoing the change (a quantity, a price, a customer with the same tax rates) lets the payment in again. A sale parked or reloaded while stale stays stale.

A card reader that has not been asked yet when such a change is made is not asked: `collectTerminalLeg` answers `failed` with the reason `coupon_carry_stale`, shown as the same sentence. A filled-in payment is no longer recorded as taken when Complete cannot read the stored orders of such a sale.

`startTender` also refused when such a sale held a card payment in progress, so the payment could not be checked or cancelled. Now the payment screen opens on it and takes no new money.

When the till knows that another order finished the sale, Pay and Complete answer with the sentence for a finished sale instead of the advice to reopen it without the coupon, which could have the customer pay twice.

Without a card reader, a card charged on a separate terminal after the sentence is shown is refused when it is recorded. Undo the change, then record it; where the change cannot be undone, reverse the charge on the terminal.
