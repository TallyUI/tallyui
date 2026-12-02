---
'@tallyui/components': patch
---

POSLayout: in the split layout the column that gives way (products when checkout opens, checkout when it closes, or the previous `columnKey`) now fades out over 200 ms while the new one fades in, as WCPOS v2's crossfade does. It stays mounted but inert to taps and the screen reader during the fade, then unmounts. Reduced motion and the stacked layout swap at once, as before.
