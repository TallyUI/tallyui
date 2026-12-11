---
"@tallyui/components": minor
---

`SalesFiltersBar`, and `SalesRoom` through it, take four optional props, so a host can build v2's report rows without copying the bar:
- `actions`: the row's right end, as v2's Print summary or Export CSV;
- `accessory`: a chip after Status;
- `hideStatus`: leaves out the Status choice, for a closures screen;
- `testIDPrefix`: defaults to `sales`, so existing testids are unchanged.
