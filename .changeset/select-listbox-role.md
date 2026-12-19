---
'@tallyui/components': patch
'@tallyui/primitives': patch
---

Select's open list is a listbox on web and each option reports aria-selected, as WAI-ARIA and v2's Radix Select do; the chosen option still takes focus when the list opens.
