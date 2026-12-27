---
'@tallyui/components': minor
'@tallyui/pos': minor
---

A barcode scanned with a keyboard scanner while a price, quantity or stock keypad, or the quantity keypad of a refund row, is open closes the keypad and writes nothing. Before, its digits could become the price, the quantity or the stock count. What counts as a scan follows the running `useBarcodeScanner`'s threshold and shortest barcode, or 24 ms and 8 characters without one, so a shop with shorter codes sets the shortest barcode length. New in `@tallyui/pos`: `wedgeRule`, which reads that rule. No host change is needed.
