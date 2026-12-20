---
'@tallyui/components': patch
---

Variation options in the variations popover and ProductVariantPicker are drawn as WCPOS v2's chips: 44 px pills with the selected fill, dimmed values faded to 45%, labels on one line. In the popover, pressing the picked value again now keeps it, as in v2. A group that already has a pick stays free to change; an impossible combination says Variant not available instead of locking the other values.
