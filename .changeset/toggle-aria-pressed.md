---
'@tallyui/components': patch
---

Toggle buttons in the refund, charge, discount and price forms and the date presets announce `aria-pressed` on web, as v2's Chip does, instead of `aria-selected`, which a button does not support.
