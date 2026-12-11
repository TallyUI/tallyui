---
'@tallyui/components': patch
---

The Products screen's editable price and stock cells now read their text from the components catalogue: the field and Manage names, the store-basis line, "Not editable from the till.", the whole-number and price errors, and the store outcome notices. The product edit sheet's notices use the same keys. This adds 21 `product_edit.*` keys and 4 `products_screen.*` keys. English text is unchanged.
