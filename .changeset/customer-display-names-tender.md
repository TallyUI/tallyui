---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The customer display names the tender: one quiet line under the payment amount with the connector's own label (the payment method descriptor's title, matched by the leg's `methodId`, else its method), one line per leg with its amount on a completed split payment, and nothing for a leg with no label. **The default label changed.** A host that passes no `methodTitle` to `createSaleDisplayPublisher` used to send the raw method id (for example `external`); it now sends the descriptor title from `receipt.paymentMethods` (default: the core Cash and Card terminal methods), or an empty label, which the display does not show, when none matches. Pass `methodTitle` to keep your own labels. `DisplayPayment` gains an optional `legs` list.
