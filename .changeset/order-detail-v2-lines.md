---
'@tallyui/components': patch
---

`OrderDetail` follows WCPOS v2 in three places: an order with no items and no named fees reads "No line items." instead of showing empty column headings, a long item name takes at most two lines, and the date, store and cashier line is 13 px with a medium-weight store name and a badge that wraps below it.
