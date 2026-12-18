---
'@tallyui/components': patch
---

ContextMenu on web now has the same keyboard model as DropdownMenu: opening focuses the menu, ArrowDown, ArrowUp, Home and End walk its items, closing returns focus to where it was, and the browser's own context menu stays shut over it. In a context sub menu, ArrowRight on the trigger opens it into its first item, and ArrowLeft or Escape closes it with focus back on its trigger.
