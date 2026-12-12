---
'@tallyui/components': patch
---

The orders rows, the catalogue status line, the variant chooser's stock line and the card reader's connected line read their joins from the catalogue (`orders.row_summary`, `pos_products.status_matching`, `pos_products.variant_stock_line`, `pos_checkout.reader_state_line`), so a locale can change their order and separator.
