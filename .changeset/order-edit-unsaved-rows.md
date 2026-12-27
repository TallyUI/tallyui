---
'@tallyui/components': minor
---

`OrderEditForm` takes an optional `onUnsavedChange` and calls it with the names of the rows that hold unsaved text or an unsaved pick, each time that list changes. An app can use it to ask the cashier before it closes the order or opens another one. The new type `OrderEditRowName` lists the names. An app that does not pass it sees no change. No host change is needed.
