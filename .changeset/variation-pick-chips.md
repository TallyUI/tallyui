---
'@tallyui/components': patch
---

Variation options in the variations popover and ProductVariantPicker are drawn as WCPOS v2's chips: 44 px pills with the selected fill, dimmed values faded to 45%, labels on one line. In the popover, pressing the picked value again now keeps it, as in v2. A group that already has a pick stays free to change instead of locking the other values; once every group has a pick, a combination no variant has says Variant not available. Chips announce their state as v2's do: aria-pressed on the web, selected on native.
