---
'@tallyui/connector-vendure': minor
---

On a Vendure store that keeps money to more or fewer decimal places than the currency (3 for EUR, 2 for JPY), sales now reach the store at their right amounts: wrap the order outbox's transport with createVendureOrderTransport. A sale the store cannot hold exactly is refused on the till instead of being sent.
