---
'@tallyui/pos': minor
---

A server-capture card leg keeps its till id when the sale is finalized, so order.create sends the `clientPaymentId` its reader collect used. The stored payment keeps its `captureMode` and `paymentIntentId` (pos_orders v27, identity migration), and reopening a refused sale brings them back. Other legs are unchanged, and the wire is unchanged.
