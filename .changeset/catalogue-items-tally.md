---
"@tallyui/components": patch
---

Catalogue: in the category tiles browse, a host's `items` now follow an open category level (only that category's supplied items are drawn and counted), and the footer's "Showing N of M" counts M against the supplied list when `items` is set, so N never exceeds M. With no `items`, or in chips mode, nothing changes.
