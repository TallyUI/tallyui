---
'@tallyui/components': minor
---

OrderTable: opt into `resizableColumns` to resize columns by dragging a header edge, using the arrow keys, or using accessibility actions, as on WCPOS v2's orders screen. The last flexible column fills the remaining space, fixed-width columns and the Open column stay fixed, and widths reset when the table unmounts.
Set `OrderTableColumn.resizable` to `false` to omit that column's resize handle.
Every header now carries the test id `<testID>-head-<column id>`, with or without `resizableColumns`.
