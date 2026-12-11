---
'@tallyui/components': patch
---

With `variationsStyle="drill"`, the In Stock filter now applies inside the drill too, as in WCPOS v2. While it is on, options that are out of stock are hidden, and so are backorders unless `inStockKeepsBackorder` is set. The tile's "N options" count leaves them out as well. With In Stock off, every option shows, and those out of stock are marked Sold out.
