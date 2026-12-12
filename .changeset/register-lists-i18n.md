---
'@tallyui/components': patch
---

The cashier sheet's drawer line, the hand-over slip's register line and the open register card's last closure read their joins from the catalogue (`cashier_sheet.register_opened`, `common.detail_separator`, `register.closure_amount`), so a locale can change their order and separator.
