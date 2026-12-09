---
'@tallyui/components': minor
---

`OrderNoteSheet` takes an optional `onPrint`, and `Cart`'s `noteSheet` forwards it: WCPOS v2's Order details draws Print beside Close, and Print closes the sheet before calling `onPrint`.
