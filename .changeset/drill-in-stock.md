---
'@tallyui/components': patch
---

With `variationsStyle="drill"`, the In Stock filter now applies inside the drill too, as in WCPOS v2. While it is on, options that are out of stock are hidden, and so are backorders unless `inStockKeepsBackorder` is set. A product whose options would all be hidden still opens, with every option shown. The tile's "N options" count still counts every option. With In Stock off, every option shows, and those out of stock are marked as such. The list chooser, the popover and the table rows are unchanged.
