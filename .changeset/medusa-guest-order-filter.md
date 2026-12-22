---
'@tallyui/connector-medusa': minor
'@tallyui/core': patch
---

Filter Medusa order history to orders with no customer by passing `customerId: 'guest'` to `listOrders`. This requires MedusaPOS plugin contract 34 or later.
