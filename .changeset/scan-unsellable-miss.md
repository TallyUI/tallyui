---
'@tallyui/components': patch
---

`Catalogue`: a code lookup (Enter in the search box) checks sellable products first.

- **A draft, archived or disabled product that shares a barcode or SKU** with a sellable product no longer hides it. The sellable product is selected.
- **Out-of-stock products** are unaffected and still scan in.
- **A code that matches only an unsellable product** goes to `onSelect`, and the cart refuses it with "Not for sale at this till" (see the `NOT_FOR_SALE` entry in this release). `onCodeMiss` fires only for a code that matches no product at all.
