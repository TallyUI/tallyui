---
'@tallyui/components': patch
---

Dialog: the centred panel never grows past the window, and a new `DialogBody` scrolls between the title and the footer; MovementSheet, OrderNoteSheet (without its JSON tab) and ShortcutHelpSheet use it, so their title and confirm or Close stay in view on a short window.
