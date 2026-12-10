---
'@tallyui/components': minor
---

`OrderNoteSheet` (the Order details sheet) now reads all of its text through the catalogue (i18n slice 5c). That covers:

- the title, Close, and the note label and placeholder;
- the Tax exempt switch, its hint and the exemption reason fields;
- the custom-fields section, including its hidden-field count.

The English text is unchanged, and a `label` you pass still wins. With no `label`, the placeholder reads the whole catalogue sentence "Add customer note" instead of lower-casing a word. `CartNoteInput` now treats `label={null}` the same as no label rather than throwing.
