---
'@tallyui/pos': minor
---

Adds the order-pay leg (WOO-ORDER-PAY 2 of 4): a gate, the store read after the page, and a state machine with its poll and journal for paying a whole sale on the store's order-pay page. Nothing uses it yet.
`reconcile` takes the sale id and its till payments, reads the attempt from the journal, never reads the store over a till payment, and does nothing while an attempt runs, a journal write is pending, or the stored attempt is not the leg's own. After `dispose()` a leg starts no further work (no store read, no state change, no new journal write, no page shown) and closes a page it has open; a settle write it already started still lands. The journal applies one sale's calls in order, and a read sees every write called before it.
