---
'@tallyui/components': patch
---

On the web, a focused `ContextMenuTrigger` now opens its menu with Shift+F10 or the Menu key, at the same place a long press opens it, and Escape returns focus to the trigger. Plain F10, a disabled trigger and a caller's `onKeyDown` that calls `preventDefault()` leave it closed. Native is unchanged.
