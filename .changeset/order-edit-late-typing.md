---
'@tallyui/components': patch
---

`OrderEditForm` asks about text that was typed on an old store value and reached the form just after a new one. Before, the next Save could put the old address or note back over the store's new one without a question. An untouched note or address now takes a new store value in a new input, so a cashier with the cursor in it taps the field again. No host change is needed.
