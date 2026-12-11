---
"@tallyui/components": patch
---

`Slider` now gives its `aria-label` or `accessibilityLabel` to the thumb, which carries `role="slider"`, rather than to the root group. Screen readers now announce the barcode sound volume and catalogue tile size sliders by name.
