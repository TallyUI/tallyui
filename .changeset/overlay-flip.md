---
'@tallyui/primitives': patch
---

Positioned overlays (Select, Combobox, Popover, DropdownMenu, ContextMenu, HoverCard and Tooltip) now open on the other side of their trigger when the asked-for side does not fit in the window and the other side does. Before, a Select or Combobox near the window bottom was clamped up over its own trigger. When neither side fits, the content keeps its side and is clamped as before. With `avoidCollisions={false}` nothing changes.
