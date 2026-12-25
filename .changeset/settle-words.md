---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A parked sale whose store settings changed names only a way out that is there. Once its payment is cancelled or found taken, the cart and the payment screen say to park the sale, and no longer to check or cancel the payment. A refused sale that can be discarded without a manager is no longer said to need one.

New in `@tallyui/pos`: `SALE_SETTLE_ONLY_PARK`, `settleOnlySentence(order)` and `PARKED_SALE_SETTINGS_CHANGED_DISCARD`. An app that compares a refusal with `SALE_SETTLE_ONLY` or `PARKED_SALE_SETTINGS_CHANGED` should also expect the new sentences.
