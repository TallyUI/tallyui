---
'@tallyui/components': patch
---

`OrdersList`'s order detail lines and payment lines, and `Receipt`'s quantity-times-price row, read their wording from the catalogue (`orders.detail_line`, `orders.payment_line`, `orders.payment_line_reference`, `receipt.quantity_price`), so a locale can change their order and separators.
