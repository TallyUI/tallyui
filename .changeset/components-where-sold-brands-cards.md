---
'@tallyui/components': minor
---

The Sales room adds WCPOS v2's Where sold card (the period's gross split In store / Online, from `SalesFigures.whereSold.channel`) after Payments, and its Brands card (net by brand, lines with no brand left out) after Categories. Brands shows only when some line has a brand or a cost. `SalesCardId` gains `'where-sold'` and `'brands'`, so `hide`/`hideCards` can leave either out.
