---
'@tallyui/connector-vendure': minor
---

The Vendure connector can ask how an unconfirmed card payment ended: `paymentOutcomes` sends `POST /tally/v1/payment-outcomes` for up to 50 payments. Nothing changes until the Vendure POS plugin answers the route and lists `payment.outcomes` in its contracts, and the app hands the function to `useOrderOutbox` for such a store. The route is expected to accept `TallyPosSell` or `CreateOrder`.
