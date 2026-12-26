---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The Refunds card can now say that a refund could not be read instead of "None in this period". Pass the hook's `unreadable` to `salesFigures` as the new `unreadableRefunds`: the card, its panel and the printed summary then count the rows the connector could not read, and bad rows that could not be placed. Without it only bad rows of the report itself are named. `useStoreRefundsInRange` now leaves a row of the report whose amount cannot be counted in `refunds`, so take sums from `salesFigures`, not from that list. It also counts an unreadable row that is alone on the last page, which it dropped before. `SalesSummaryLabels` has a new field `refundsNotCounted`: add it where an app builds the whole object, and translate it, since the printed row is in English otherwise.
