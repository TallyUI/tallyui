---
'@tallyui/pos': patch
---

Reopening a refused order keeps every line apart. Before, two equal lines of an order without coupons came back as one: the tax rounded per line could change by a cent or more against the money already taken, and a line discount or an edited SKU of one line reached the units of the other.
