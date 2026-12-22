---
"@tallyui/pos": minor
"@tallyui/components": minor
---

Pass the till's refund records as `refunds` to `OrdersList` and the receipt reprint builders to show amounts still owed and amounts the payment provider has yet to confirm. Pass `paymentMethods` to name each owed method on the receipt. For `OrderDetail`, format the result of `refundPartsOf(refunds, orderId)` and pass the rows as `refundParts`. These rows are for information only. Hosts that omit the new options see no change.
