---
"@tallyui/pos": minor
"@tallyui/components": minor
---

The new Print receipts as an image switch lets shops turn on image printing for individual printers. Pass the `receiptAsImage` prop to `PrinterForm` when the transport has `drawReceipt`. The `printer_profiles` collection moves to schema version 1 and keeps existing profiles unchanged; `addPrinterProfileCollection` now refuses a `multiInstance` database.
