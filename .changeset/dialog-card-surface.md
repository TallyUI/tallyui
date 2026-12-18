---
'@tallyui/components': patch
---

`DialogContent` (centred and side sheets) and `AlertDialogContent` are drawn on the card surface, as WCPOS v2's dialogs, instead of the page background. A `bg-*` className passed by the caller still wins.
