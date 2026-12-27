---
'@tallyui/components': patch
---

In the products table, a stock count, price, sale price or name that the cashier types and then corrects back to what the cell showed is no longer sent to the store. Until now, when another till had changed the value while the cell was reading it, that sent the old value over the new one: a sale could be undone in stock, or a sale price removed. The cell now shows the store's value. The stock and price cells of the product edit sheet do the same. A really different value is sent as before, and so is the old value when the cashier types it to undo their own last save and the store still holds that save. No host change is needed.
