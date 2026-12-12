---
'@tallyui/components': patch
---

RefundForm: when the shipping or adjustment amount cannot be read, its message ("Enter a number.", "Use at most 2 decimal places." and the rest of parsePrice's messages) now comes from the components catalogue through the same mapping the price, discount and charge forms use, so a locale can translate it. No key was added and the English is unchanged.
