---
'@tallyui/components': patch
---

`RegisterCount` keeps its count list at least 128 px tall on a host shorter than its header and footer: the whole count (header, list, footer) then scrolls as one so Close stays reachable, while a tall host keeps the header and footer pinned around the list as before.
