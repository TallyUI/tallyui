---
'@tallyui/components': patch
---

`ProductPrice` keeps its no-price dash muted when `className` sets a text colour, so the Products screen's Price column and the catalogue poster tile no longer draw "-" in the foreground colour. Adds the `products_screen.search_products` and `products_screen.search_products_label` catalogue keys.
