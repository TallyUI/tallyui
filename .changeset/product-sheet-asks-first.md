---
'@tallyui/components': patch
---

`ProductEditSheet` no longer lets a Save write over another person's change unseen. A read that comes back while the cashier has unsaved text, for example after saving another field or after Sync, can bring a new store value for the name, SKU, categories, status or a custom field. The row now shows that value, and its Save stays off until the cashier presses "Use the store's" or "Keep mine". A row that was not touched follows the store as before. The question about a status that takes a product off the till now sends only the status it named. No host change is needed.
