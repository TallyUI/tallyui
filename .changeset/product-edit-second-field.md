---
'@tallyui/pos': patch
'@tallyui/components': patch
---

When you edit two fields on the same product in quick succession, the till now sends the second change after the first save finishes, even if your sign-in renews during the save, and drops it if your editing session changes. If the first save is unconfirmed, or the screen is hidden, the till stops without sending the second change. If the store refuses both changes, each field shows its own notice.

In the product table, a value typed before the product's current values have loaded is no longer sent half-typed: going back to a field turns its waiting change into a draft again, and hiding the table drops it.

An open product edit sheet reads again when the store, cashier or pricing changes.
