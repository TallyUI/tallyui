---
'@tallyui/components': minor
---

`ClosurePanel` takes an optional `onPrint`. With it, the footer shows **Print closure** between Close and Recount…, as WCPOS v2's closure panel does. The button stays enabled offline and reads "Printing…" while the print runs. A `false` result shows "Printing failed. Try again." above the footer; a throw shows the error's message. Without `onPrint` the panel is unchanged, so an app that kept `ClosureSheet` only for its reprint can now open `ClosurePanel` alone.
