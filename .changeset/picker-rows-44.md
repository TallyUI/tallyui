---
'@tallyui/components': patch
'@tallyui/primitives': patch
---

Filter-pill pickers draw v2's 44 px rows with 12 px side padding, and a press anywhere on the picker's search field focuses its input. The combobox Input now runs its own open-on-focus handler before a caller's `onFocus` instead of being replaced by it.
