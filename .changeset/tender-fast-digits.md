---
'@tallyui/pos': minor
'@tallyui/components': patch
---

The tender pane keeps every digit of an amount typed quickly while `useBarcodeScanner` is listening. When it reads a scan, it puts back the entry from before the scan and tells the cashier, also for codes with capital letters. The number keypad now reads those codes as scans too.
