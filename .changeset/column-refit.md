---
'@tallyui/components': patch
---

ProductTable and OrderTable with `resizableColumns`: the last flexible column now keeps a 64 px minimum, resized or not. After the first resize, the other flexible columns shrink in proportion when the table narrows, down to 64 px, and return to their widths when it widens, so the last column no longer collapses and the row no longer overflows.
