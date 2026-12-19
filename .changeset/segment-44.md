---
"@tallyui/components": patch
---

`ToggleGroup attached` draws v2's 44 px segmented control: the group is at least 44 px tall including its border (`min-h-ctl`), its items size by padding (`py-1.5`) instead of the size variant's 40 px height, and its labels are 14 px (`text-base`) instead of 13 px. Non-attached ToggleGroup and Toggle are unchanged. Display settings' Scale steps size to their labels with `px-2` below the `sm` breakpoint; from `sm` up they stay equal `px-3` cells.
