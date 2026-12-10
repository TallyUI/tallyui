---
'@tallyui/components': minor
---

`PriceForm`, `DiscountForm`, `DiscountChips` and the `LinePopover` action buttons now read their text through the catalogue (i18n slice 5e).
- **PriceForm:** the title, the price and reason labels, the placeholder, the quick-discount keys' labels, Apply and Cancel.
- **DiscountForm:** the value and kind labels.
- **DiscountChips:** the remove label.
- **LinePopover:** each action button's accessible name, which is now `pos_cart.line_action`, so a locale can change the word order.

`parsePrice` and `parseDiscount` still return the same English. The forms translate that text when they show it, so the parse errors appear in the cashier's language. The English text is unchanged. Line names, discount labels and amounts are not translated.
