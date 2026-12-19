---
"@tallyui/components": patch
---

ProductPrice's range row: a blank or whitespace-only `rangeSeparator` falls back to `' - '`, as v2 always draws a dash between the two prices, instead of drawing an empty Text and reading a double-spaced label.
