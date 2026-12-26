---
'@tallyui/connector-vendure': minor
---

The Vendure connector can ask how an unconfirmed card payment ended: `paymentOutcomes` sends `POST /tally/v1/payment-outcomes` for up to 50 payments. The till asks only a store that lists `payment.outcomes` in its contracts, so nothing changes until the Vendure POS plugin answers it. The route accepts `TallyPosSell` or `CreateOrder`.
