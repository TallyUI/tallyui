---
'@tallyui/core': minor
'@tallyui/components': minor
'@tallyui/connector-medusa': minor
'@tallyui/connector-vendure': minor
---

A Medusa or Vendure store can now say in `/tally/v1/info` that it understands a payment taken while no register session was open (`paymentWithoutSession: 1`). At such a store the till leaves that payment out of the session's expected cash and tells the store so, at any order version. No store plugin declares it yet, so no figure changes. A server on `@tallyui/core` that does not declare it refuses such a sale, and the cashier is told why and what to do. Known limit (#3559): when a store declares it and later stops, a sale completed before that is refused until the store declares it again; a server that ignores the field takes the sale and expects more cash than the till. The contract is `docs/contract/payment-without-session.md`.
