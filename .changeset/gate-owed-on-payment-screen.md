---
"@tallyui/pos": minor
"@tallyui/components": patch
---

A payment screen that was opened without asking the app's `tenderGate` takes no new money until the gate has been asked.

`startTender` opens the payment screen without asking the gate when new payments are stopped and a card payment is still in progress, so that the payment can be checked or cancelled. If the reason went away on that screen (a line removed, or the store taking returned items again), new money could be taken without the gate. Now `addTender` and `setTender` refuse there with the new `TENDER_GATE_NOT_ASKED`: "Go back to the sale and start the payment again before you take more money." While that sentence is shown and the sale cannot complete, Back in `TenderPane` returns to the cart at once and keeps every payment on the sale. Apps without a `tenderGate` see no change.
