---
'@tallyui/components': minor
---

`TenderPane` with `completeOnPaid` now also completes a sale when the cashier recovers a reader payment with Check payment, as WCPOS v2 does. It also completes when the host mounts the pane again between the payment and the completion, for example because the layout changed; a Retry stays a Retry after such a remount. A sale that is already paid when tender opens, and a sale with nothing to pay, still wait for Complete sale (#3031).

Nothing completes while the cancel-payment view is open. Keep taking payment then completes a sale that is already paid. After a refused Cancel and void, the sale waits for Complete sale.
