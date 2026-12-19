---
'@tallyui/components': patch
---

An empty array or an empty fragment passed to a slot (a footer, header, empty state or actions slot) now draws nothing, as `null` does: no empty footer bar, rule or wrapper. An array or fragment that holds something still draws. NavRail's `footer` also draws nothing for `false`, `0` or `''`, and OrderTable's `footer` and `emptyState` follow the same rule.
