---
'@tallyui/primitives': patch
---

Two menu fixes (#2081).

- **One Escape, one sub menu.** In `ContextMenu` and `DropdownMenu`, a sub menu that is already open when the menu opens (`Sub` with `defaultOpen` or controlled `open`) now closes first on Escape, as one opened through its trigger always did. Layers on the web dismiss stack are ordered by the React tree, so a parent pushed after its child goes under it.
- **A touch long press keeps the ContextMenu open.** On the web, the click that ends the long press that opened a `ContextMenu` is swallowed, so it no longer closes the menu through its overlay or picks an item under the finger. A new press works as before.
