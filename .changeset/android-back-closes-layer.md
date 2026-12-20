---
'@tallyui/primitives': patch
---

Android: one hardware back press closes only the top open Dialog, AlertDialog, Popover, Select, Combobox, DropdownMenu or ContextMenu (and their sub menus), as WCPOS v2's overlays do. A layer whose `onEscapeKeyDown` calls `preventDefault()` refuses back as well, and with nothing open the press is left to the app. Web and iOS are unchanged.
