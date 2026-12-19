---
'@tallyui/components': minor
---

The Products screen's Price cell shows a variable product's lowest and highest variant price as WCPOS v2 does ("€25.00 - €28.00") instead of "from €25.00", through the new `ProductPrice` prop `variantPrices="range"`. Catalogue tiles and every other `ProductPrice` keep the "from" wording.
