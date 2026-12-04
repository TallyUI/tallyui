---
'@tallyui/pos': minor
---

A server-capture card leg gets a UUIDv7 id when it is added and records its payment intent (`Payment.paymentIntentId`, `OrderBuilder.setPaymentIntent`, `useSale().setTenderIntent`); a draft restore keeps it. Other legs are unchanged.
