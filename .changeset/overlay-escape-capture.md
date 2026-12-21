---
'@tallyui/primitives': patch
---

On web, Escape typed in a field inside a Popover now closes the Popover (it listens in the capture phase, as Dialog does), and Tooltip and HoverCard close on Escape before a Dialog beneath them.
