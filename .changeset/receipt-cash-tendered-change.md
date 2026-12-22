---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A cash payment on a receipt now prints the amount paid, then Tendered and Change under it, on the first print and on reprints; change prints once. This covers the `Receipt` component, the built-in thermal and HTML templates and plain ESC/POS receipts.

`ReceiptData.payments[]` gains an optional `tender` (`paidMinor`, `tenderedMinor`, `changeMinor`), and the template data gains `tender` on each payment and `changeInLegs`. Existing fields keep their values, so a host's own template prints as before. New export: `changeLeftMinor`.
