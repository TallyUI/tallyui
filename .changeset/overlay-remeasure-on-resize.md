---
'@tallyui/primitives': patch
---

An open Tooltip, HoverCard, DropdownMenu, ContextMenu, Popover, Select or Combobox now re-measures its trigger when the window size changes (a web resize, a native rotation), so it stays against the trigger instead of where the trigger was when it opened. It listens only while open.
