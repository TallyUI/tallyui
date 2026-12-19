---
'@tallyui/components': patch
---

Products screen columns: a new `nameEdit` option draws the Product cell's name as an inline field, as WCPOS v2. Focus reads the store, and blur or Enter saves a changed, non-blank name through the controller's existing name edit. Without `nameEdit` the name is unchanged plain text.
