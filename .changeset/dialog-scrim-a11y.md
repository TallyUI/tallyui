---
'@tallyui/primitives': patch
'@tallyui/components': patch
---

`aria-modal` now sits on Dialog and AlertDialog Content instead of their Overlay. The scrims that `DialogContent` and `AlertDialogContent` draw are no longer a Tab stop on the web and are hidden from screen readers. Clicking the scrim still closes a Dialog.
