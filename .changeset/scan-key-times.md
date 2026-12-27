---
'@tallyui/components': minor
'@tallyui/pos': minor
---

A barcode scan is told from typing by when its keys were made, not by when the page got to them. On a slow device a keyboard scanner's keys were handled late, so `useBarcodeScanner` could report a code without its first digits, and an open keypad could take the scan as typing. New in `@tallyui/pos`: `wedgeKeyTime`, which gives a key event's time for `createWedgeDetector`'s `handleKey`. No host change is needed.
