---
'@tallyui/pos': patch
---

The Standard receipt templates (58 mm, 80 mm and HTML) print the Order row only when `order.number` is non-empty. A host can print an unpaid bill through the Standard template with a blank order number, the bill's title in `document.title` and no payments, and it prints no empty Order row. Receipts with an order number print as before (#2082).
