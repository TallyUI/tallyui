---
'@tallyui/primitives': patch
---

Web: Tab and Shift+Tab stay inside the top open Dialog or AlertDialog, wrapping at its edges, as WCPOS v2's Radix dialog does. A Select, menu, Combobox or Popover opened inside the dialog keeps its own keys while it is on top. Closing the dialog returns focus to the element that opened it, unless focus has already moved elsewhere. Native platforms are unchanged.
