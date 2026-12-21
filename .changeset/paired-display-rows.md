---
"@tallyui/components": minor
---

`CustomerDisplaySettings` lists the paired displays in the style of WCPOS v2: a desktop icon tinted while the display is connected, the name, when the store last saw it, its state with a dot, and Forget in the row's menu instead of a button. Two things differ from v2: the last-seen line is left out while the display has a live link, and on a phone the menu stays at the end of the row. Forget still asks first, and its question follows a display that is renamed while it is open. The row's Forget button is gone; a host test that pressed `forget-<id>` directly now opens `display-menu-<id>` first. No prop changes.
