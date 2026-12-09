---
'@tallyui/theme': minor
'@tallyui/components': patch
---

New `selected` and `selected-foreground` colour tokens (WCPOS v2's segmented-control selection). `ToggleGroup attached` now draws v2's SegmentedControl: equal `flex-1` halves, the pressed item filled `bg-selected` with `text-selected-foreground`, the others `text-muted-foreground`; Add Discount's Quick discount / Coupon tabs use it (#1876). Apps with their own theme variants add `--color-selected` and `--color-selected-foreground` to each variant.
