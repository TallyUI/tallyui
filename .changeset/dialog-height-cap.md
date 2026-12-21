---
'@tallyui/components': patch
---

Dialog: the centred panel never grows past the window, and a new `DialogBody` scrolls between the title and the actions. MovementSheet, OrderNoteSheet (without its JSON tab), ShortcutHelpSheet, ClosureSheet, SwitchConfirm and RestartReleaseDialog use it, so on a short window their title stays in view and so does the confirm, Close or Done button. SwitchConfirm's default stacked buttons scroll with the text. MovementSheet's warnings stay above Confirm, outside the scrolling part.
