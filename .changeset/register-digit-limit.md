---
'@tallyui/components': patch
---

A barcode scanned into one of the register's cash amounts is no longer taken as money. In `OpenRegisterCard`, `RegisterCount`, `RecountSheet` and `MovementSheet`, a typed amount with 12 or more digits before the decimal separator, leading zeros included, is now refused whole: the screen says "That number is too large. Clear it to type an amount.", its confirm button is disabled, and nothing is recorded or sent. Amounts up to 99,999,999,999.99 work as before, and so does a cash count made with the notes and coins tiles. A stored count that is too long must be retyped before the register closes. A shorter code, such as an EAN-8, is still taken as a number.

`OpenRegisterCard`, `RegisterCount` and `RecountSheet` also say why an amount with too many decimal places is refused ("Enter an amount with at most 2 decimal places."). Before, only the button was disabled. `RegisterCount` checks its amounts again when the cashier confirms closing without a sale that is not in this session yet, so an amount changed behind that dialog cannot close the register.
