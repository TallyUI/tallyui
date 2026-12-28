---
'@tallyui/pos': minor
'@tallyui/components': minor
---

On stores without dated refunds, the Refunds card and its panel now show what was refunded on the period's sales and say “Refunded on this period's sales, on any day”. Previously they read “None in this period”. `salesFigures` now provides the refund rows, refund count and number of refunded orders in `refunds.embedded` for these stores.
