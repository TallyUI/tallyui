---
'@tallyui/components': minor
---

Pickers and inline forms now block keyboard shortcuts: `PopoverContent`, `SelectContent`, `ComboboxContent`, `DropdownMenuContent`, `ContextMenuContent`, `CustomerDropdown`, the catalogue variation popover and `TaxBasedOn` while open, and `DiscountForm`, `PriceForm` and `ChargeForm` while mounted, so a chord cannot check out or void behind them. In a text field the arrow, Home/End, PageUp/PageDown, Backspace and Delete keys now go to the field whatever the modifiers, so Alt+←/→ no longer switches carts from inside a field; Alt+letter chords such as Alt+P still run there. The provider now listens in the capture phase, because react-native-web's `TextInput` stops keydown propagation: until now no chord ran from inside a react-native-web field, and from this release Alt+F, Alt+P, Alt+D, Alt+N, Alt+V and any letter chord an app binds run from fields too. A field also keeps Ctrl/Meta+A/C/V/X/Z/Y and every key during IME composition.
