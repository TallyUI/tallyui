---
"@tallyui/pos": minor
"@tallyui/components": patch
---

Four cases around a returned item in a sale.

- A parked sale that holds a returned item and a card payment still in progress can be opened after the store stopped taking returned items, if it still adds up to the figures it was parked with. It opens at those figures, only to check or cancel that payment. Before, it could be neither opened nor discarded.
- A stored sale that holds both a returned item and a coupon takes no payment and is not completed; the till says which of the two to remove. No screen makes such a sale, so this is for damaged data.
- Reopening a refused order that holds a returned item is refused with the new `ReopenRefusal` reason `returned_line`. Before, it failed with an unnamed error. An app that lists the reasons itself adds this one.
- When new payments are stopped (a coupon beside a returned item, a total below zero with or without one, or a store that no longer takes returns) and a card payment is still in progress, `startTender` opens the payment screen to check or cancel that payment. It shows the refusal and adds no payment, and a tender gate is not asked. Before, it stayed in the cart.
