---
'@tallyui/components': minor
---

The cart and line-editing strings that i18n slice 3 left in English now read through the catalogue: the empty-cart hint, the default tax row label, the inline Decrease and Increase labels, the line discount title, the price and quantity popover trigger labels, the regular price label, the strip's Edit total label and `CartNoteInput`'s link. English text is unchanged, and a `taxLabel` or `emptyText` you pass still wins. `CartNoteInput` gains an optional `addLabel` for the collapsed link's text, for languages that should not lower-case the label.
