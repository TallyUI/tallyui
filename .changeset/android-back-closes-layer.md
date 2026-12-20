---
'@tallyui/primitives': patch
---

Android: one hardware back press closes only the top open Dialog, AlertDialog, Popover, Select, Combobox, DropdownMenu or ContextMenu (and their sub menus), as WCPOS v2's overlays do. A layer whose `onEscapeKeyDown` calls `preventDefault()` refuses back as well, and with nothing open the press is left to the app. iOS is unchanged.

A `Select.Content` with both `forceMount` and `disablePositioningStyle` (an inline list that never closes on screen, such as the customer picker's list) is no longer a dismiss layer, on web or Android: the first Escape or back press inside a dialog now closes the dialog instead of being swallowed by the list.
