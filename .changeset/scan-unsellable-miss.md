---
'@tallyui/components': patch
---

`Catalogue`: scanning or entering the code of a product the store doesn't sell now counts as a miss.

- **What counts as unsellable:** anything `traits.isSellable` rejects, such as a draft, archived or disabled product, or a Medusa product with no price in the region.
- **What happens on a miss:** `onCodeMiss(code)` is called, and the search box keeps the code.
- **Before this change:** the product was selected and could be added to the sale. A priced draft went in quietly, and an unpriced product failed with a missing-price error.
- **A draft that shares a barcode or SKU** with a published product no longer hides it.
- **Out-of-stock products** are unaffected and still scan in.
