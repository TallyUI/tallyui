---
'@tallyui/pos': patch
---

`sortProducts` treats a non-finite number (`NaN`, `Infinity`, `-Infinity`) as a missing value: it sorts last in either direction and keeps its input order. Before, a `NaN` key, such as `Date.parse` of a malformed date, broke the comparator and left the order unstable.
