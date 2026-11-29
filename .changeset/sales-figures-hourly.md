---
'@tallyui/pos': minor
'@tallyui/components': minor
---

`salesFigures` takes `bucket: 'hour'`. On a one-day range it adds `hourly`, 24 points by the store's wall-clock hour, with `comparison.hourly` for a one-day comparison. `SalesHero` draws the hourly bars when `hourly` is present. The daily series stays the default (#1232).
