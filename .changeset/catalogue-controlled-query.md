---
'@tallyui/components': minor
---

`Catalogue` takes an optional `query` prop, so the app can set the search from outside: for example, a saved filter button that carries a search (v2's saved filters). A changed value shows in the box and filters at once, without the debounce and without an `onQueryChange` call. A non-empty value leaves an open category level. Values Catalogue reported through `onQueryChange` and the prop has not passed back yet count as echoes, so an echo arriving in report order never undoes newer typing. A host stores each reported value in `query` verbatim; without `onQueryChange`, every change of `query` is an outside set.
