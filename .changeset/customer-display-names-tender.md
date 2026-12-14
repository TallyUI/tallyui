---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The customer display names the tender: one quiet line under the payment amount with the connector's own label (the payment method descriptor's title, matched by the leg's `methodId`, else its method), one line per leg with its amount on a completed split payment, and nothing for a leg with no label. `createSaleDisplayPublisher` now labels legs from `receipt.paymentMethods` (default: the core cash and card-terminal methods) when no `methodTitle` is given; `DisplayPayment` gains an optional `legs` list.
