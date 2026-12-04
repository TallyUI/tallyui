---
'@tallyui/core': minor
'@tallyui/components': patch
---

`CommandWarning` gains `payment_capture_failed` (`clientPaymentId`, `paymentIntentId`, `holdReleased`) and `payment_capture_uncertain` (`clientPaymentId`, `paymentIntentId`), for a store that captures a card payment inside order.create (#1741); `knownWarnings` keeps them and `parseCommandResult` accepts them when `clientPaymentId` is 1 to 64 characters and `paymentIntentId` 1 to 255; the orders list tells the cashier which card payment did not go through and whether the customer was charged. When the capture's outcome is unknown, it tells the cashier to check with the card payment provider before taking payment again.
