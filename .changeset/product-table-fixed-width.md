---
'@tallyui/components': minor
---

`ProductTableColumn` takes an optional fixed `width` in px, as `OrderTableColumn` does. A fixed column ignores `flex`, never resizes and has no handle. With `resizableColumns`, the last column without a `width` gives up the room, so a table ending in a narrow actions column can now widen its other columns, and the actions column keeps its width (#2369).
