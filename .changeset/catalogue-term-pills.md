---
"@tallyui/components": minor
---

`Catalogue` gains `filterTerms` and `onFilterTermPress`, passed to its `ProductFilterBar` as `terms` and `onTermPress`, so the Category, Tag and Brand chips in `filterChips` now draw as v2's pickers. The app applies those picks itself. When an app term pick leaves the grid empty, Catalogue shows the "no products match the picked filters" state, and Clear filters clears that pick too.
