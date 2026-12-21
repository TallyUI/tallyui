---
'@tallyui/components': minor
---

ProductTable's phone rows draw an on-sale product as v2's shelf tag, the struck regular price small and muted before the price, so the sale stays visible at 360 px without widening the price column, and a screen reader hears the price once and first, then "(was …)"; the table's Price column keeps "(was …)". `ProductPrice` takes optional `wasStyle` ('words' by default, or 'tag').
