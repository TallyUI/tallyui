---
'@tallyui/pos': patch
---
Each cart line keeps the stock pool it was added with. When `stockFor` has no record of a line's variant, the stock guard still counts the line in its pool, regardless of add order. Parked drafts keep the pool, but it is never sent with the order.
