---
"@tallyui/components": minor
---

`CustomerDisplaySettings` lists each paired display as WCPOS v2 does: a desktop icon tinted while the display is connected, the name, when the store last saw it (left out while it has a live link), its state with a dot, and Forget in the row's menu instead of a button. Forget still asks first. The row's Forget button is gone; a host test that pressed `forget-<id>` directly now opens `display-menu-<id>` first. No prop changes.
