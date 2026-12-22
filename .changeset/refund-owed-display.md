---
"@tallyui/pos": minor
"@tallyui/components": minor
---

Pass the till's refund records as `refunds` to `OrdersList` and the receipt reprint builders to show amounts still owed and amounts the payment provider has yet to confirm. Pass `paymentMethods` to name each owed method on the receipt. For `OrderDetail`, format the result of `refundPartsOf(refunds, orderId)` and pass the rows as `refundParts`. These rows are for information only. Hosts that omit the new options see no change.

`OrdersList` shows these amounts on history rows without expanding. Pass `refunds` to `useStoreOrderColumns`, `useStoreOrderListRow` and `SalesCardPanel` to show them on the store orders list and below the Refunds table. The panel counts each order with a refund row in the period once, with everything still owed on it, whatever the refund's date. Its printed report and CSV leave these lines out. Report figures stay the same.
