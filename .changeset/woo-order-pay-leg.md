---
'@tallyui/pos': minor
---

Adds the order-pay leg (WOO-ORDER-PAY 2 of 4): a gate, the store read after the page, and a state machine with its poll and journal for paying a whole sale on the store's order-pay page. Nothing uses it yet.
`reconcile` takes the sale's till payments, never reads the store over one, and runs from any state where no attempt is under way.
