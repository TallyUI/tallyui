---
'@tallyui/components': minor
---

`Catalogue` takes an optional `query` prop, so the app can set the search from outside: for example, a saved filter button that carries a search (v2's saved filters). A changed value shows in the box and filters at once, without the debounce and without an `onQueryChange` call. A non-empty value leaves an open category level. Feeding `onQueryChange` back into `query` is safe.
