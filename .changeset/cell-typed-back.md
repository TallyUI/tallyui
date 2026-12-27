---
'@tallyui/components': patch
---

In the products table and the product edit sheet, a stock count, price, sale price or name that the cashier types and then corrects back to what the cell showed is no longer sent to the store. Until now, when another till had changed the value while the cell was reading it, that sent the old value over the new one: a sale could be undone in stock, or a sale price removed. The cell now shows the store's value. A really different value is sent as before. No host change is needed.
