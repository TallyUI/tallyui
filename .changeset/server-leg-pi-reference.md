---
'@tallyui/pos': patch
---

A server-capture card leg's PaymentIntent now reaches the store: order.create and order.update send the leg's `paymentIntentId` as the payment's `reference`, where the store verifies it. A stored reference on such a leg stays local. Other legs are unchanged, and there is no wire, version or schema change.
