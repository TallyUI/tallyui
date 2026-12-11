---
'@tallyui/components': patch
---

The overlays behind LinePopover, the catalogue's variation popover, TaxBasedOn and CustomerDropdown are hidden from screen readers and are no longer a Tab stop on the web, as the DropdownMenu, Select and ContextMenu overlays already are. A press outside still closes each popover.
