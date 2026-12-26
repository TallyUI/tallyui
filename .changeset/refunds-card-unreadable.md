---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The Refunds card no longer says "None in this period" when a refund could not be read. `useStoreRefundsInRange` now leaves a row of the report whose amount cannot be counted in `refunds`, so take sums from `salesFigures`, not from that list. Pass the hook's `unreadable` to `salesFigures` as the new `unreadableRefunds`, so the card, its panel and the printed summary also count the rows the hook could not read or place.
