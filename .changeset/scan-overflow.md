---
'@tallyui/components': patch
'@tallyui/pos': patch
---

A barcode scanned after digits already typed no longer leaves part of itself behind as a price or a payment. On the tender pad, a digit that takes the amount past 999,999,999 minor units, or a percent past 100, now refuses the whole entry: it goes to 0, Take is disabled, and the pane shows "That number is too large. Clear it to type an amount." until the entry is cleared or set another way. The Enter that ends such a scan does nothing, so it does not press the payment method that has the focus. `TenderState` carries this as the optional `entryRefused`. On the cart line's price keypad, a price with more decimals than the currency has is refused with "Use at most 2 decimal places." instead of losing the extra digits. A shorter code that fits is still taken as a number.
