---
'@tallyui/components': patch
---

`PrintingSettings` now reads its words from the components catalogue (new `printing_settings.*` keys, plus `common.edit` and `common.cancel`). This covers:
- the Printers group;
- the Print Dialog connection line;
- the Default chip, Test Print and Edit;
- the row menu and its accessible name;
- the empty state, Add Printer and Having trouble?;
- the template sections and their empty text;
- the Auto and Unavailable printer labels;
- the Thermal chip;
- the routing selector's accessible name;
- the delete dialog, whose Cancel is now translated too.

Under a host's `I18nProvider` these follow the cashier's language. Printer names, template titles, addresses, Epson, Star and HTML stay as given. The English text is unchanged.
