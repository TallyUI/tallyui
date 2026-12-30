---
'@tallyui/pos': minor
'@tallyui/components': minor
---

Search now ignores accents and matches every typed word in any order, as WCPOS v2 does. A cashier who types `creme`, `brulee creme` or `(crème)` finds "Crème brûlée". This covers the product search, the coupon list, the searchable filter chips, and the country and state lists; a coupon is also found by a word of its code together with a word of its detail. A scanned or typed barcode or SKU still opens only its own product, and a typed coupon code is applied as before. `searchMatcher` is exported from `@tallyui/pos`, so your own lists can search the same way.
