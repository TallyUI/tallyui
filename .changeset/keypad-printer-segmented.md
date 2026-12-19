---
"@tallyui/components": patch
---

The close-mode line keypads draw their value at v2's 14 px (`text-base`): the price value row grows from 13 px, and the stepper quantity steps down from 16 px, so five digits fit its cell (six and more stay `text-xs`). PrinterForm's Connection and Vendor pickers become the attached 44 px ToggleGroup with equal cells, as v2's segmented controls; below the `sm` breakpoint their label sits above the control.
