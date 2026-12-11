---
'@tallyui/primitives': patch
'@tallyui/components': patch
---

`aria-modal` now sits on Dialog and AlertDialog Content instead of their Overlay. The scrim `DialogContent` draws is no longer a Tab stop on the web, and the scrims `DialogContent` and `AlertDialogContent` draw are hidden from screen readers. Clicking the scrim still closes a Dialog.
