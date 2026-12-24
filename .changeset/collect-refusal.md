---
"@tallyui/pos": minor
"@tallyui/components": minor
---

The card reader is no longer asked for a payment on a reopened sale that was already finished as another order. Until now the pane said "take no payment here" and still sent the payment to the reader, so the customer could be charged twice.

`useSale`'s `collectTerminalLeg` now answers `refused` with the `finishedElsewhere` sentence as the error, and records no payment. When the other order arrives after the press but before the reader is asked, the payment is marked failed with the new reason `finished_elsewhere`, and `TerminalLegView` says why. A payment voided in that moment is not sent to the reader either.

The reader is still asked when the till can't read its stored orders within 1.5 seconds, and an order that arrives while the reader collects does not stop it. Cash and a card payment recorded by hand are still taken with the warning, as before. Hosts that call `collectTerminalLeg` from `@tallyui/pos` with their own sale object can pass the new optional `collectRefusal`.
