---
'@tallyui/components': minor
---

Pickers and inline forms now block keyboard shortcuts: `PopoverContent`, `SelectContent`, `ComboboxContent`, `DropdownMenuContent` and `ContextMenuContent` while open, and `DiscountForm` and `PriceForm` while mounted, so a chord cannot check out or void behind them. In a text field the arrow, Home/End, PageUp/PageDown, Backspace and Delete keys now go to the field whatever the modifiers, so Alt+←/→ no longer switches carts from inside a field; Alt+letter chords such as Alt+P still run there.
