---
"@tallyui/components": patch
---

Products screen: the Product cell of `productsScreenColumns` shows, under a variable product's name, one line per option group from the optional `getVariantOptions` trait ("Size: XS, S, M, L, XL"), then the variation count with a chevron after it ("15 variations ›"), as in WCPOS v2. A connector without `getVariantOptions` shows the count line only.
