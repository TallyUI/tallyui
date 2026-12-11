---
'@tallyui/components': patch
---

`PrinterForm` now reads its words from the components catalogue: the row labels and their accessible names, the Network/Print Dialog/Bluetooth/USB connection choices, the Generic vendor, Automatic and the two receipt languages, the drawer pins, Find Printers, No printers found, Test Print, and the validation and printer-search errors (new `printer_form.*` keys, plus `common.name`, `common.cancel` and `common.save`). Under a host's `I18nProvider` these follow the cashier's language, and an error already on screen changes language with it. A refusal string returned by `onSave` is still shown exactly as given. Brand and protocol names (Epson, Star, ESC/POS, StarPRNT, Star Line) and the paper widths stay as they are. The English text is unchanged.
