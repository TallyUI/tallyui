---
'@tallyui/pos': minor
'@tallyui/components': minor
---

`Catalogue` can debounce its search as WCPOS v2 does (`searchDebounceMs`, v2 uses 250) and find products by extra app-given text (`searchText`, e.g. a store's added search fields); `searchProducts` takes the same accessor as an optional fourth argument. Both are opt-in; without them nothing changes.
