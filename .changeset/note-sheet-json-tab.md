---
'@tallyui/components': minor
---

`OrderNoteSheet` takes an optional `json`: when given, the sheet's fields sit under WCPOS v2's Form / JSON tabs (`RecordTabs`, testID `order-note-tabs`), with Close below the tabs; without it the sheet is unchanged. `Cart`'s `noteSheet` gains `json?: boolean`, which shows `sale.order` in that JSON tab.
