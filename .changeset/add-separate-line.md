---
'@tallyui/pos': minor
---

Adding a product that is already on several matching lines, for example after a split, now starts a new line. Before, it raised the first of them, which could be a unit with its own price or discount. `useSale().add` takes `{ separate: true }` to start a new line every time.
