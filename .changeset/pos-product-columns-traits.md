---
'@tallyui/components': patch
---

`usePosProductColumns(options?, traits?)` takes the product traits as an optional second argument, so the till columns read the same filtered traits an app gives `Catalogue` (for example with private categories left out) instead of the provider's unfiltered ones.
