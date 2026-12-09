---
'@tallyui/components': patch
---

`CustomersList` and `CustomerSelect` call `onEndReached` once when their rows do not fill the list, so a first page that fits the view no longer stops the next page from loading (#1881).
