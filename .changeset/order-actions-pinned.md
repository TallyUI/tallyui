---
'@tallyui/components': minor
---

The order's actions row is now its own component, `OrderDetailActions`, and `RecordTabs` takes a `footer` drawn under the panels on every tab. A host that shows `OrderDetail` in `RecordTabs` can pin Close and the order's actions under View, Edit and JSON, as v2's order dialog does. `OrderDetail` still draws the same row when its action callbacks are passed.
