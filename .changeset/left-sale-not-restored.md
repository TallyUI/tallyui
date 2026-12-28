---
'@tallyui/pos': minor
---

`newSale()` now returns `null` when it started an empty sale and the refusal sentence when it did not. A sale left with `newSale()` is not restored or listed by a till that starts later in the same page, also when the removal of its live draft fails, and the till tries that removal again until it succeeds.
